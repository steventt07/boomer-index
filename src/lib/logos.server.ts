// Fills in logos for companies shown on the page that have no saved lookup yet.
// One context.dev brand lookup per domain, ever; results (including "none found") are cached in brand_logos.
import { fetchBrandLogo } from "./boomer.server";
import { AI_LABS, YC_COMPANIES } from "./cohorts";
import { FORTUNE_500 } from "./fortune500";
import { isBrokenLogoUrl, isLogoNeedingRepair } from "./logos";
import { WORDMARK_AUDIT_AT, WORDMARK_LOGO_URLS } from "./wordmark-logos";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

const BATCH_SIZE = 200;
const PAGE_SIZE = 1000;

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function readAllPages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[] | null> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await read(from, from + PAGE_SIZE - 1);
    if (page.error) return null;
    rows.push(...(page.data ?? []));
    if ((page.data?.length ?? 0) < PAGE_SIZE) return rows;
  }
}

export async function readBrandLogos(domains: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(domains)];
  if (!unique.length) return out;
  const supabase = await admin();
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += BATCH_SIZE) batches.push(unique.slice(i, i + BATCH_SIZE));
  const results = await Promise.all(
    batches.map((batch) =>
      supabase
        .from("brand_logos")
        .select("domain, logo")
        .in("domain", batch)
        .not("logo", "is", null),
    ),
  );
  for (const { data, error } of results) {
    if (error) {
      console.error("brand_logos read failed", error);
      continue;
    }
    for (const row of data ?? []) {
      if (row.logo && !isBrokenLogoUrl(row.logo)) out.set(row.domain, row.logo);
    }
  }
  return out;
}

export async function fillMissingLogos(limit = 10): Promise<number> {
  const boundedLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (!boundedLimit || !process.env["CONTEXT_DEV_API_KEY"]) return 0;
  const supabase = await admin();
  const [lookups, known, feed] = await Promise.all([
    readAllPages<{ domain: string; logo?: string | null }>((from, to) =>
      supabase
        .from("lookups")
        .select("domain, logo")
        .not("logo", "is", null)
        .order("domain")
        .range(from, to),
    ),
    readAllPages<{ domain: string; logo?: string | null; fetched_at?: string | null }>((from, to) =>
      supabase
        .from("brand_logos")
        .select("domain, logo, fetched_at")
        .order("domain")
        .range(from, to),
    ),
    readAllPages<{ domain: string | null }>((from, to) =>
      supabase
        .from("feed_items")
        .select("domain")
        .not("domain", "is", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (!lookups || !known || !feed) return 0;

  const badUrlByDomain = new Map<string, Set<string>>();
  const lookupNeedsLogoUpdate = new Set<string>();
  const addBad = (domain: string, url: string | null | undefined) => {
    if (!url || !isLogoNeedingRepair(url)) return;
    let set = badUrlByDomain.get(domain);
    if (!set) {
      set = new Set();
      badUrlByDomain.set(domain, set);
    }
    set.add(url);
  };
  for (const row of lookups) {
    if (isLogoNeedingRepair(row.logo)) {
      lookupNeedsLogoUpdate.add(row.domain);
      addBad(row.domain, row.logo);
    }
  }
  for (const row of known) {
    if (isLogoNeedingRepair(row.logo)) {
      addBad(row.domain, row.logo);
    }
  }

  const repairDomains = [...badUrlByDomain.keys()];
  const repairSet = new Set(repairDomains);

  // One-time wordmark upgrades run after urgent repairs and new logos. A
  // brand_logos row fetched since the audit marks the domain done, so this
  // never refetches the same domain twice.
  const upgradedAt = Date.parse(WORDMARK_AUDIT_AT);
  const upgradeDone = new Set(
    known
      .filter((row) => row.fetched_at && Date.parse(row.fetched_at) >= upgradedAt)
      .map((row) => row.domain),
  );
  const currentLogo = new Map<string, string>();
  for (const row of known) if (row.logo) currentLogo.set(row.domain, row.logo);
  for (const row of lookups) if (row.logo) currentLogo.set(row.domain, row.logo);
  const upgradeDomains = new Set(
    [...lookups, ...known]
      .filter(
        (row) =>
          row.logo &&
          WORDMARK_LOGO_URLS.has(row.logo) &&
          !upgradeDone.has(row.domain) &&
          !repairSet.has(row.domain),
      )
      .map((row) => row.domain),
  );
  const lookupHasWordmark = new Set(
    lookups.filter((row) => row.logo && WORDMARK_LOGO_URLS.has(row.logo)).map((row) => row.domain),
  );
  const skip = new Set([...lookups, ...known].map((r) => r.domain));
  const wanted = [
    ...new Set([
      ...feed
        .map((r) => r.domain)
        .filter((domain): domain is string => typeof domain === "string" && domain.length > 0),
      ...AI_LABS.map((c) => c.domain),
      ...YC_COMPANIES.map((c) => c.domain),
      ...FORTUNE_500.map((c) => c.domain),
    ]),
  ];
  const todo = [
    ...repairDomains,
    ...wanted.filter((d) => !skip.has(d) && !repairSet.has(d)),
    ...upgradeDomains,
  ].slice(0, boundedLimit);

  let filled = 0;
  for (let i = 0; i < todo.length; i += 5) {
    const batch = todo.slice(i, i + 5);
    const results = await Promise.all(
      batch.map(async (domain) => {
        const excludeUrls = badUrlByDomain.get(domain);
        const fetched = excludeUrls?.size
          ? await fetchBrandLogo(domain, { excludeUrls })
          : await fetchBrandLogo(domain);
        return { domain, ...fetched };
      }),
    );
    const rows = results
      .filter((r) => r.status === 200 || r.status === 404)
      .map((r) => ({
        domain: r.domain,
        // An upgrade that finds nothing keeps the existing wordmark.
        logo: r.logo ?? (upgradeDomains.has(r.domain) ? (currentLogo.get(r.domain) ?? null) : null),
        fetched_at: new Date().toISOString(),
      }));
    if (rows.length) await supabase.from("brand_logos").upsert(rows);
    for (const r of results) {
      const upgradeFound =
        upgradeDomains.has(r.domain) && lookupHasWordmark.has(r.domain) && Boolean(r.logo);
      if (
        (r.status === 200 || r.status === 404) &&
        (lookupNeedsLogoUpdate.has(r.domain) || upgradeFound)
      ) {
        const table = supabase.from("lookups");
        if ("update" in table && typeof table.update === "function") {
          await table.update({ logo: r.logo }).eq("domain", r.domain);
        }
      }
    }
    filled += rows.filter((r) => r.logo).length;
    if (results.some((r) => r.status === 402 || r.status === 429)) break;
  }
  return filled;
}
