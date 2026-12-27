import type { StoredFeedItem } from "./feeds";
type Admin = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
const PAGE = 500;

/** A unique domain cursor is stable even when every scored_at timestamp ties.
 * Callers order by domain and apply the cursor before the page limit. */
export async function domainPages<T extends { domain: string }>(
  fetchPage: (
    after: string | null,
    limit: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  let after: string | null = null;
  for (;;) {
    const { data, error } = await fetchPage(after, PAGE);
    if (error || !data) throw new Error("Company directory read failed.");
    rows.push(...data);
    if (data.length < PAGE) return rows;
    const next = data.at(-1)!.domain;
    if (!next || next === after) throw new Error("Company directory did not advance.");
    after = next;
  }
}

export function sitemapCompanies(db: Admin) {
  return domainPages((after, limit) => {
    let query = db
      .from("lookups")
      .select("domain, scored_at")
      .eq("incomplete", false)
      .not("score", "is", null);
    if (after) query = query.gt("domain", after);
    return query.order("domain").limit(limit);
  });
}

export function companyDirectory(db: Admin) {
  return domainPages((after, limit) => {
    let query = db.from("lookups").select("domain, name");
    if (after) query = query.gt("domain", after);
    return query.order("domain").limit(limit);
  });
}

export function supplierDirectory(db: Admin) {
  return domainPages((after, limit) => {
    let query = db.from("subprocessor_lists").select("domain, vendors").eq("status", "found");
    if (after) query = query.gt("domain", after);
    return query.order("domain").limit(limit);
  });
}

/** Group in SQL first, using id to break publication-date ties. Each full page
 * resolves at least one domain. Drop those domains entirely from the next read,
 * so a prolific vendor can't consume any other company's incident allowance. */
export async function latestIncidents(
  db: Admin,
  domains: readonly string[],
  now: number,
  limit: 5 | 20 = 20,
) {
  const out: StoredFeedItem[] = [];
  const cutoff = new Date(now - 1825 * 86_400_000).toISOString().slice(0, 10);
  const through = new Date(now).toISOString().slice(0, 10);
  const unique = [...new Set(domains.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 100) {
    let remaining = unique.slice(i, i + 100);
    while (remaining.length) {
      const size = remaining.length === 1 ? limit : PAGE;
      const { data, error } = await db
        .from("feed_items")
        .select("domain, company_name, headline, cve_id, product, published_on, source_url")
        .in("domain", remaining)
        .eq("source", "news")
        .is("cve_id", null)
        .gte("published_on", cutoff)
        .lte("published_on", through)
        .order("domain")
        .order("published_on", { ascending: false })
        .order("id")
        .limit(size);
      if (error || !data) throw new Error("Incident feed is unavailable.");
      const buckets = new Map<string, StoredFeedItem[]>();
      for (const row of data) {
        if (!row.domain || row.cve_id !== null) continue;
        const list = buckets.get(row.domain) ?? [];
        if (list.length < limit) list.push(row);
        buckets.set(row.domain, list);
      }
      const last = data.at(-1)?.domain;
      const done = new Set<string>();
      for (const [domain, rows] of buckets) {
        if (data.length === size && domain === last && rows.length < limit) continue;
        done.add(domain);
        out.push(...rows);
      }
      if (data.length < size) break;
      if (!done.size) throw new Error("Incident feed did not advance.");
      remaining = remaining.filter((domain) => !done.has(domain));
    }
  }
  return out;
}
