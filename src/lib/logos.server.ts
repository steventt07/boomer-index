// Fills in logos for companies shown on the page that have no saved lookup yet.
// One context.dev brand lookup per domain, ever; results (including "none found") are cached in brand_logos.
import { fetchBrandLogo } from "./boomer.server";
import { FORTUNE_500 } from "./fortune500";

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
      supabase.from("brand_logos").select("domain, logo").in("domain", batch).not("logo", "is", null),
    ),
  );
  for (const { data, error } of results) {
    if (error) {
      console.error("brand_logos read failed", error);
      continue;
    }
    for (const row of data ?? []) if (row.logo) out.set(row.domain, row.logo);
  }
  return out;
}

export async function fillMissingLogos(limit = 10): Promise<number> {
  const boundedLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (!boundedLimit || !process.env["CONTEXT_DEV_API_KEY"]) return 0;
  const supabase = await admin();
  const [lookups, known, feed] = await Promise.all([
    readAllPages((from, to) =>
      supabase.from("lookups").select("domain").not("logo", "is", null).order("domain").range(from, to),
    ),
    readAllPages((from, to) =>
      supabase.from("brand_logos").select("domain").order("domain").range(from, to),
    ),
    readAllPages((from, to) =>
      supabase.from("feed_items").select("domain").not("domain", "is", null).order("id").range(from, to),
    ),
  ]);
  if (!lookups || !known || !feed) return 0;
  const skip = new Set([...lookups, ...known].map((r) => r.domain));
  const wanted = [
    ...new Set([
      ...feed.map((r) => r.domain).filter((domain): domain is string => typeof domain === "string" && domain.length > 0),
      ...FORTUNE_500.map((c) => c.domain),
    ]),
  ];
  const todo = wanted.filter((d) => !skip.has(d)).slice(0, boundedLimit);
  let filled = 0;
  for (let i = 0; i < todo.length; i += 5) {
    const batch = todo.slice(i, i + 5);
    const results = await Promise.all(batch.map(async (domain) => ({ domain, ...(await fetchBrandLogo(domain)) })));
    const rows = results.filter((r) => r.status === 200 || r.status === 404).map((r) => ({ domain: r.domain, logo: r.logo, fetched_at: new Date().toISOString() }));
    if (rows.length) await supabase.from("brand_logos").upsert(rows);
    filled += rows.filter((r) => r.logo).length;
    if (results.some((r) => r.status === 402 || r.status === 429)) break;
  }
  return filled;
}
