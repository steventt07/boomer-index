import { AsyncLocalStorage } from "node:async_hooks";
type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

type PaidWindow = {
  db: AdminClient;
  deadline: number;
  signal: AbortSignal;
  paused: boolean;
  recorded: boolean;
  purpose: "drain" | "ingest";
};
const paidWindow = new AsyncLocalStorage<PaidWindow>();

/** Bound every downstream request, including follow-up discovery and scrapes.
 * Request-local state keeps a job's pause/deadline separate from visitors. */
export function withPaidWindow<T>(
  db: AdminClient,
  deadline: number,
  purpose: PaidWindow["purpose"],
  work: () => Promise<T>,
) {
  const signal = AbortSignal.timeout(Math.max(0, Math.floor(deadline - Date.now())));
  return paidWindow.run({ db, deadline, signal, paused: false, recorded: false, purpose }, work);
}
export function currentPaidWindow() {
  return paidWindow.getStore();
}

export async function canStartPaidBatch(
  db: AdminClient,
  deadline: number,
  requiredMs: number,
  nowMs = Date.now(),
) {
  if (paidWindow.getStore()?.paused || Date.now() + requiredMs >= deadline) return false;
  try {
    const { data, error } = await db
      .from("auto_score_daily")
      .select("stopped_at")
      .eq("day", new Date(nowMs).toISOString().slice(0, 10))
      .maybeSingle();
    return (
      !error &&
      !data?.stopped_at &&
      !paidWindow.getStore()?.paused &&
      Date.now() + requiredMs < deadline
    );
  } catch {
    // A broken accounting read must not admit another paid batch.
    return false;
  }
}

export async function stopAutoScoreForDay(supabase: AdminClient, reason: string): Promise<void> {
  const scope = currentPaidWindow();
  if (scope) {
    scope.paused = true;
    if (scope.recorded) return;
  }
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("auto_score_daily")
    .upsert(
      { day: now.slice(0, 10), stopped_at: now, stop_reason: reason, updated_at: now },
      { onConflict: "day" },
    );
  if (error) throw new Error("Could not pause automatic scoring.");
  if (scope) scope.recorded = true;
}
