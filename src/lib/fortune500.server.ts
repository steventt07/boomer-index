// Fortune 500 coverage: service-role reads of saved lookups plus queue writes.
// No scores are invented here — a row only shows a number when a real lookup saved one.
import { readBrandLogos } from "./logos.server";
import {
  buildFortune500Rows,
  fortune500Coverage,
  fortune500MaxRank,
  fortune500Scope,
  fortune500ToQueue,
  type Fortune500Data,
  type Fortune500Lookup,
  type Fortune500QueueEntry,
} from "./fortune500";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

const LOOKUP_COLUMNS = "domain, name, logo, score, incomplete, scored_at";

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function maxRank(): number {
  return fortune500MaxRank(process.env["FORTUNE_500_MAX_RANK"]);
}

async function readState(supabase: AdminClient) {
  const [lookups, queue] = await Promise.all([
    supabase.from("lookups").select(LOOKUP_COLUMNS),
    supabase.from("score_queue").select("domain, status"),
  ]);
  if (lookups.error || queue.error) {
    console.error("Fortune 500 state read failed", lookups.error ?? queue.error);
    throw new Error("The Fortune 500 list is unavailable right now.");
  }
  return {
    lookups: (lookups.data ?? []) as Fortune500Lookup[],
    queue: (queue.data ?? []) as Fortune500QueueEntry[],
  };
}

export async function readFortune500(): Promise<Fortune500Data> {
  const scope = fortune500Scope(maxRank());
  const supabase = await admin();
  const { lookups, queue } = await readState(supabase);
  const built = buildFortune500Rows(scope, lookups, queue);
  const brandLogos = await readBrandLogos(built.filter((r) => !r.logo).map((r) => r.domain));
  const rows = built.map((r) => (r.logo ? r : { ...r, logo: brandLogos.get(r.domain) ?? null }));
  return {
    coverage: fortune500Coverage(rows),
    rows: rows.filter((row) => row.status !== "pending"),
    maxRank: scope.length,
  };
}

// Lines the companies that still have no saved result up, biggest first, so the
// existing capped drain picks them up. Nothing here calls the research API.
export async function queueFortune500(): Promise<{ queued: number; maxRank: number }> {
  const limit = maxRank();
  const scope = fortune500Scope(limit);
  if (!scope.length) return { queued: 0, maxRank: 0 };

  const supabase = await admin();
  const { lookups, queue } = await readState(supabase);
  const rows = buildFortune500Rows(scope, lookups, queue);
  const domains = fortune500ToQueue(rows);
  if (!domains.length) return { queued: 0, maxRank: scope.length };

  const byDomain = new Map(rows.map((row) => [row.domain, row]));
  const now = Date.now();
  // Stagger created_at by rank (all in the past) so the FIFO drain scores the
  // biggest companies first.
  const base = now - (scope.length + 1) * 1000;
  const upserts = domains.map((domain) => {
    const row = byDomain.get(domain)!;
    return {
      domain,
      company_name: row.company,
      status: "queued" as const,
      last_error: null,
      created_at: new Date(base + row.rank * 1000).toISOString(),
      updated_at: new Date(now).toISOString(),
    };
  });

  const { error } = await supabase.from("score_queue").upsert(upserts, { onConflict: "domain" });
  if (error) {
    console.error("Fortune 500 queueing failed", error);
    throw new Error("Could not line up the Fortune 500 for scoring.");
  }
  console.info(`[feed] Queued ${upserts.length} Fortune 500 companies; rank cap ${limit}`);
  return { queued: upserts.length, maxRank: scope.length };
}
