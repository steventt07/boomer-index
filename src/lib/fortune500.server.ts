// Fortune 500 coverage: service-role reads of saved lookups plus queue writes.
// No scores are invented here — a row only shows a number when a real lookup saved one.
import { isBrokenLogoUrl, resolveDisplayLogo } from "./logos";
import { readBrandLogos } from "./logos.server";
import {
  buildFortune500Rows,
  fortune500Coverage,
  fortune500MaxRank,
  fortune500Scope,
  fortune500StaleToRequeue,
  fortune500ToQueue,
  type Fortune500Data,
  type Fortune500Lookup,
  type Fortune500QueueEntry,
} from "./fortune500";
import { CURRENT_METHOD_VERSION } from "./history";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

const LOOKUP_COLUMNS = "domain, name, logo, score, incomplete, scored_at" as const;
const QUEUE_LOOKUP_COLUMNS =
  "domain, name, logo, score, incomplete, scored_at, method_version:result->>methodVersion" as const;
const BATCH_SIZE = 200;

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function maxRank(): number {
  return fortune500MaxRank(process.env["FORTUNE_500_MAX_RANK"]);
}

function chunkDomains(domains: readonly string[], size = BATCH_SIZE): string[][] {
  const batches: string[][] = [];
  for (let i = 0; i < domains.length; i += size) batches.push(domains.slice(i, i + size));
  return batches;
}

async function readState(supabase: AdminClient, domains: readonly string[], includeMethodVersion = false) {
  if (!domains.length) {
    return { lookups: [] as Fortune500Lookup[], queue: [] as Fortune500QueueEntry[] };
  }
  const batches = chunkDomains(domains);
  const results = await Promise.all(
    batches.map(async (batch) =>
      Promise.all([
        includeMethodVersion
          ? supabase.from("lookups").select(QUEUE_LOOKUP_COLUMNS).in("domain", batch)
          : supabase.from("lookups").select(LOOKUP_COLUMNS).in("domain", batch),
        supabase.from("score_queue").select("domain, status").in("domain", batch),
      ]),
    ),
  );
  const lookups: Fortune500Lookup[] = [];
  const queue: Fortune500QueueEntry[] = [];
  for (const [lookupRes, queueRes] of results) {
    if (lookupRes.error || queueRes.error) {
      console.error("Fortune 500 state read failed", lookupRes.error ?? queueRes.error);
      throw new Error("The Fortune 500 list is unavailable right now.");
    }
    lookups.push(...((lookupRes.data ?? []) as Fortune500Lookup[]));
    queue.push(...((queueRes.data ?? []) as Fortune500QueueEntry[]));
  }
  return { lookups, queue };
}

export async function readFortune500(): Promise<Fortune500Data> {
  const scope = fortune500Scope(maxRank());
  const supabase = await admin();
  const { lookups, queue } = await readState(
    supabase,
    scope.map((company) => company.domain),
  );
  const built = buildFortune500Rows(scope, lookups, queue);
  const coverage = fortune500Coverage(built);
  const visible = built.filter((row) => row.status !== "pending");
  const brandLogos = await readBrandLogos(
    visible.filter((r) => !r.logo || isBrokenLogoUrl(r.logo)).map((r) => r.domain),
  ).catch(() => new Map<string, string>());
  const rows = visible.map((r) => ({
    ...r,
    logo: resolveDisplayLogo(r.logo, brandLogos.get(r.domain)),
  }));
  return {
    coverage,
    rows,
    maxRank: scope.length,
  };
}

// Lines up pending and stale pre-current-methodology companies, pending & biggest first,
// so the existing capped drain picks them up after cohorts. Nothing here calls the research API.
export async function queueFortune500(): Promise<{ queued: number; maxRank: number }> {
  const limit = maxRank();
  const scope = fortune500Scope(limit);
  if (!scope.length) return { queued: 0, maxRank: 0 };

  const supabase = await admin();
  const { lookups, queue } = await readState(
    supabase,
    scope.map((company) => company.domain),
    true,
  );
  const rows = buildFortune500Rows(scope, lookups, queue);
  const pendingDomains = fortune500ToQueue(rows);
  const staleDomains = fortune500StaleToRequeue(scope, lookups, queue, CURRENT_METHOD_VERSION);
  if (!pendingDomains.length && !staleDomains.length) return { queued: 0, maxRank: scope.length };

  const byDomain = new Map(rows.map((row) => [row.domain, row]));
  const queueStatusByDomain = new Map(queue.map((entry) => [entry.domain, entry.status]));
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  // Stagger created_at in the past (pending before stale, biggest ranks first, all after 2020 cohort epochs).
  const pendingBase = now - (scope.length * 2 + 2) * 1000;
  const staleBase = now - (scope.length + 1) * 1000;

  const seen = new Set<string>();
  const buildRow = (domain: string, baseMs: number) => {
    const row = byDomain.get(domain)!;
    return {
      domain,
      company_name: row.company,
      status: "queued" as const,
      attempts: 0,
      last_error: null,
      created_at: new Date(baseMs + row.rank * 1000).toISOString(),
      updated_at: nowIso,
    };
  };

  const candidates = [
    ...pendingDomains.filter((d) => !seen.has(d) && seen.add(d)).map((d) => buildRow(d, pendingBase)),
    ...staleDomains.filter((d) => !seen.has(d) && seen.add(d)).map((d) => buildRow(d, staleBase)),
  ];

  const freshInserts: typeof candidates = [];
  const requeueDone: typeof candidates = [];
  for (const row of candidates) {
    const existingStatus = queueStatusByDomain.get(row.domain);
    if (!existingStatus) freshInserts.push(row);
    else if (existingStatus === "done") requeueDone.push(row);
  }

  if (freshInserts.length) {
    const { error } = await supabase.from("score_queue").upsert(freshInserts, { onConflict: "domain", ignoreDuplicates: true });
    if (error) {
      console.error("Fortune 500 queueing failed", error);
      throw new Error("Could not line up the Fortune 500 for scoring.");
    }
  }
  if (requeueDone.length) {
    const { error } = await supabase.from("score_queue").upsert(requeueDone, { onConflict: "domain" });
    if (error) {
      console.error("Fortune 500 re-queueing failed", error);
      throw new Error("Could not line up the Fortune 500 for scoring.");
    }
  }

  const queued = freshInserts.length + requeueDone.length;
  console.info(`[feed] Queued ${queued} Fortune 500 companies (fresh=${freshInserts.length}, stale=${requeueDone.length}); rank cap ${limit}`);
  return { queued, maxRank: scope.length };
}
