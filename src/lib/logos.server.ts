// Fills in logos for companies shown on the page that have no saved lookup yet.
// One context.dev brand lookup per domain, ever; results (including "none found") are cached in brand_logos.
import { fetchBrandLogo } from "./boomer.server";
import { FORTUNE_500 } from "./fortune500";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

export async function readBrandLogos(domains: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!domains.length) return out;
  const { data, error } = await (await admin()).from("brand_logos").select("domain, logo").in("domain", domains).not("logo", "is", null);
  if (error) {
    console.error("brand_logos read failed", error);
    return out;
  }
  for (const row of data ?? []) if (row.logo) out.set(row.domain, row.logo);
  return out;
}

export async function fillMissingLogos(limit = 10): Promise<number> {
  if (!process.env["CONTEXT_DEV_API_KEY"]) return 0;
  const supabase = await admin();
  const [lookups, known, feed] = await Promise.all([
    supabase.from("lookups").select("domain").not("logo", "is", null),
    supabase.from("brand_logos").select("domain"),
    supabase.from("feed_items").select("domain").not("domain", "is", null),
  ]);
  if (lookups.error || known.error || feed.error) return 0;
  const skip = new Set([...(lookups.data ?? []), ...(known.data ?? [])].map((r) => r.domain));
  const wanted = [...new Set([...(feed.data ?? []).map((r) => r.domain as string), ...FORTUNE_500.map((c) => c.domain)])];
  const todo = wanted.filter((d) => !skip.has(d)).slice(0, limit);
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
