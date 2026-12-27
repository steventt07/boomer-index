import { z } from "zod";
import type { HistoryPoint } from "./history";

type Admin = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
export type HistoryRollup = {
  totals: Map<string, { sum: number; n: number; restated: boolean }>;
  versions: Map<string, string>;
  byDomain: Record<string, HistoryPoint[]>;
};

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int().nonnegative();
const total = z.object({
  snapshot_date: day,
  restated: z.boolean(),
  n: count,
  points: z.number().nullable(),
});
const span = z.object({
  domain: z.string(),
  method_version: z.string(),
  first_day: day,
  last_day: day,
  n: count,
});
const dateRow = z.object({ domain: z.string(), last_day: day });
const point = z.object({
  domain: z.string(),
  snapshot_date: day,
  method_version: z.string(),
  score: z.number(),
  restated: z.boolean(),
});
const previousWeek = (date: string) =>
  new Date(Date.parse(date) - 7 * 86400000).toISOString().slice(0, 10);

type Query = PromiseLike<{ data: unknown[] | null; error: { code: string } | null }>;
const pageSize = 1000;
class Unsupported extends Error {}
async function pages<T>(schema: z.ZodType<T>, query: (from: number, to: number) => Query) {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await query(from, from + pageSize - 1);
    if (error?.code === "PGRST123" || error?.code === "PGRST100") throw new Unsupported();
    if (error || !data) throw new Error("History aggregates are temporarily unavailable.");
    const parsed = z.array(schema).safeParse(data);
    if (!parsed.success) throw new Unsupported();
    rows.push(...parsed.data);
    if (data.length < pageSize) return rows;
  }
}

/**
 * Read the closed UTC days through the existing service-role client. Some
 * PostgREST hosts disable aggregate functions. No migrations or privileges
 * are needed for the date/domain streaming fallback.
 */
export async function readClosedHistory(db: Admin, today: string): Promise<HistoryRollup | null> {
  try {
    const days = await pages(total, (from, to) =>
      db
        .from("score_history")
        .select("snapshot_date,restated,points:score.sum(),n:score.count()")
        .lt("snapshot_date", today)
        .order("snapshot_date")
        .order("restated")
        .range(from, to),
    );
    const state: HistoryRollup = {
      totals: new Map(),
      versions: new Map(),
      byDomain: Object.create(null),
    };
    let totalRows = 0;
    for (const row of days) {
      if (!row.n) continue;
      const value = state.totals.get(row.snapshot_date) ?? { sum: 0, n: 0, restated: false };
      if (row.points === null) return null;
      value.sum += row.points;
      value.n += row.n;
      value.restated ||= row.restated;
      totalRows += row.n;
      state.totals.set(row.snapshot_date, value);
    }
    if (!days.length) return state;

    // A method can change on an incomplete day. Such a day affects the
    // following version, but it must contribute neither a point nor a flag.
    const spans = (scored: boolean) =>
      pages(span, (from, to) => {
        let query = db
          .from("score_history")
          .select(
            "domain,method_version,first_day:snapshot_date.min(),last_day:snapshot_date.max(),n:count()",
          )
          .lt("snapshot_date", today);
        query = scored ? query.not("score", "is", null) : query.is("score", null);
        return query.order("domain").order("method_version").range(from, to);
      });
    const [scored, missing] = await Promise.all([spans(true), spans(false)]);
    if (scored.reduce((sum, r) => sum + r.n, 0) !== totalRows) return null;
    type Period = { first: string; last: string; firstScore?: string; version: string };
    const companies = new Map<string, Map<string, Period>>();
    const latest = new Map<string, string>();
    for (const batch of [scored, missing])
      for (const row of batch) {
        const versions = companies.get(row.domain) ?? new Map<string, Period>();
        const version = row.method_version;
        if (!version) return null;
        const period = versions.get(version) ?? {
          first: row.first_day,
          last: row.last_day,
          version,
        };
        if (batch === scored) {
          period.firstScore = row.first_day;
          if ((latest.get(row.domain) ?? "") < row.last_day) latest.set(row.domain, row.last_day);
        }
        if (row.first_day < period.first) period.first = row.first_day;
        if (row.last_day > period.last) period.last = row.last_day;
        versions.set(version, period);
        companies.set(row.domain, versions);
      }
    const changes = new Set<string>();
    for (const [domain, versions] of companies) {
      const periods = [...versions.values()].sort((a, b) => a.first.localeCompare(b.first));
      for (const [index, period] of periods.entries()) {
        if (!index) continue;
        // Reverting to an earlier version makes grouped ranges ambiguous.
        // Reconstruct the full sequence using the cursor in that case.
        if (period.first <= periods[index - 1]!.last) return null;
        if (period.first === period.firstScore) {
          const value = state.totals.get(period.first);
          if (!value) return null;
          value.restated = true;
          changes.add(domain + "|" + period.first);
        }
      }
      state.versions.set(domain, periods.at(-1)!.version);
    }

    // Retain the latest scored point and the two possible 7-day baselines,
    // one for an unchanged company and one if a new score arrives today.
    const needed = new Set(latest.values());
    if (!needed.size) return state;
    if (needed.size > 5) return null;
    const cutoffs = new Set([...needed, today].map(previousWeek));
    for (const cutoff of cutoffs) {
      const anchors = await pages(dateRow, (from, to) =>
        db
          .from("score_history")
          .select("domain,last_day:snapshot_date.max()")
          .not("score", "is", null)
          .lte("snapshot_date", cutoff)
          .order("domain")
          .range(from, to),
      );
      for (const row of anchors) needed.add(row.last_day);
      if (needed.size > 16) return null;
    }
    const points = await pages(point, (from, to) =>
      db
        .from("score_history")
        .select("domain,snapshot_date,score,method_version,restated")
        .in("snapshot_date", [...needed])
        .not("score", "is", null)
        .order("snapshot_date")
        .order("domain")
        .range(from, to),
    );
    for (const row of points) {
      (state.byDomain[row.domain] ??= []).push({
        date: row.snapshot_date,
        score: row.score,
        methodVersion: row.method_version,
        restated: row.restated || changes.has(row.domain + "|" + row.snapshot_date),
      });
    }
    for (const [domain, date] of latest)
      if (state.byDomain[domain]?.at(-1)?.date !== date) return null;
    return state;
  } catch (error) {
    if (error instanceof Unsupported) return null;
    throw error;
  }
}
