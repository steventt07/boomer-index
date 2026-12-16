import type { Database } from "@/integrations/supabase/types";
import { extractHibpBreachDate } from "./daily-hacks";
import type { BoomerResult } from "./scoring";
import {
  extractVendorBreach,
  isNamedCompany,
  normalizeVendor,
  VENDOR_DOMAINS,
  type SubprocessorBreachSignal,
} from "./subprocessors";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
const DAY_MS = 86_400_000;
const FIVE_YEARS_DAYS = 1825;
const PAGE_SIZE = 1000;
const BATCH_SIZE = 200;

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function savedResult(value: unknown): BoomerResult | null {
  const row = asObject(value);
  if (
    !row ||
    typeof row["incomplete"] !== "boolean" ||
    !Array.isArray(row["metrics"]) ||
    !row["metrics"].every((m) => {
      const metric = asObject(m);
      return (
        metric &&
        Array.isArray(metric["signals"]) &&
        metric["signals"].every((sig) => typeof asObject(sig)?.["text"] === "string")
      );
    })
  ) {
    return null;
  }
  return value as BoomerResult;
}

async function readAllLookupNames(
  db: AdminClient,
): Promise<Array<{ domain: string; name: string | null }>> {
  const rows: Array<{ domain: string; name: string | null }> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await db
      .from("lookups")
      .select("domain, name")
      .order("domain")
      .range(from, from + PAGE_SIZE - 1);
    if (page.error) return rows;
    rows.push(...(page.data ?? []));
    if ((page.data?.length ?? 0) < PAGE_SIZE) return rows;
  }
}

export async function readSubprocessorBreachesForScoring(
  domain: string,
  now = Date.now(),
): Promise<SubprocessorBreachSignal[]> {
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanDomain) return [];

  try {
    const db = await admin();
    const list = await db
      .from("subprocessor_lists")
      .select("status, vendors")
      .eq("domain", cleanDomain)
      .maybeSingle();
    if (list.error || !list.data || list.data.status !== "found") return [];
    const rawVendors = Array.isArray(list.data.vendors) ? list.data.vendors : [];
    if (!rawVendors.length) return [];

    const names = await readAllLookupNames(db);
    const byName = new Map<string, Set<string>>();
    for (const row of names) {
      if (!row.name) continue;
      const key = normalizeVendor(row.name);
      if (!key) continue;
      const set = byName.get(key) ?? new Set<string>();
      set.add(row.domain);
      byName.set(key, set);
    }

    const vendorByDomain = new Map<string, { name: string; domain: string; purpose?: string }>();
    for (const entry of rawVendors) {
      const obj = asObject(entry);
      const name = typeof obj?.["name"] === "string" ? obj["name"].trim() : "";
      const keySource = typeof obj?.["key"] === "string" && obj["key"] ? obj["key"] : name;
      if (!isNamedCompany(name) || !keySource) continue;
      const key = normalizeVendor(keySource);
      if (!key) continue;
      const exact = byName.get(key);
      const resolved = VENDOR_DOMAINS[key] ?? (exact?.size === 1 ? ([...exact][0] ?? null) : null);
      if (!resolved || resolved === cleanDomain) continue;
      if (!vendorByDomain.has(resolved)) {
        const purpose =
          typeof obj?.["purpose"] === "string" && obj["purpose"] ? obj["purpose"] : undefined;
        vendorByDomain.set(resolved, {
          name,
          domain: resolved,
          ...(purpose ? { purpose } : {}),
        });
      }
    }

    const resolvedDomains = [...vendorByDomain.keys()];
    if (!resolvedDomains.length) return [];

    const lookupRows: Array<
      Pick<
        Database["public"]["Tables"]["lookups"]["Row"],
        "domain" | "name" | "result" | "incomplete"
      >
    > = [];
    const feedHacksByDomain = new Map<
      string,
      Array<{ headline: string; published_on: string; source_url: string; product?: string | null }>
    >();
    const cutoff5y = new Date(now - FIVE_YEARS_DAYS * DAY_MS).toISOString().slice(0, 10);
    const today = new Date(now).toISOString().slice(0, 10);

    for (let offset = 0; offset < resolvedDomains.length; offset += BATCH_SIZE) {
      const batch = resolvedDomains.slice(offset, offset + BATCH_SIZE);
      const [lookupsRes, feedRes] = await Promise.all([
        db
          .from("lookups")
          .select("domain, name, result, incomplete")
          .in("domain", batch)
          .order("domain")
          .limit(batch.length),
        db
          .from("feed_items")
          .select("domain, headline, cve_id, product, published_on, source_url")
          .in("domain", batch)
          .eq("source", "news")
          .gte("published_on", cutoff5y)
          .lte("published_on", today)
          .order("published_on", { ascending: false })
          .limit(batch.length * 5),
      ]);
      if (!lookupsRes.error && lookupsRes.data) {
        lookupRows.push(...lookupsRes.data);
      }
      if (!feedRes.error && feedRes.data) {
        for (const row of feedRes.data) {
          if (!row.domain || row.cve_id !== null) continue;
          const dateHint = extractHibpBreachDate(row.headline) ?? row.published_on;
          const bucket = feedHacksByDomain.get(row.domain) ?? [];
          bucket.push({
            headline: row.headline,
            published_on: dateHint,
            source_url: row.source_url,
            product: row.product,
          });
          feedHacksByDomain.set(row.domain, bucket);
        }
      }
    }

    const lookupMap = new Map(lookupRows.map((row) => [row.domain, row]));
    const signals: SubprocessorBreachSignal[] = [];
    for (const [vendorDomain, vendorMeta] of vendorByDomain) {
      const row = lookupMap.get(vendorDomain);
      const result = row ? savedResult(row.result) : null;
      const hacks = feedHacksByDomain.get(vendorDomain) ?? [];
      const breach = extractVendorBreach(vendorMeta, result, hacks, now);
      if (breach && breach.points > 0) signals.push(breach);
    }

    return signals.sort(
      (a, b) =>
        b.points - a.points ||
        b.incidentDate.localeCompare(a.incidentDate) ||
        a.vendorDomain.localeCompare(b.vendorDomain),
    );
  } catch {
    return [];
  }
}
