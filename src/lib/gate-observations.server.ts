import { RANK_POOL_CACHE_TTL_MS } from "./ranking";
import type { TrustPolicyEvaluation } from "./trust-policy";

// Counts only, scoped to this worker and UTC day. Never retain query or company data.
type Outcome = Pick<TrustPolicyEvaluation, "unavailable" | "rankPool">;
let day = "",
  unavailable = 0,
  stale = 0;
function roll(now: number) {
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    unavailable = 0;
    stale = 0;
  }
}
export function observeHold(outcome?: Outcome, now = Date.now()) {
  if (outcome && !outcome.unavailable) return;
  roll(now);
  unavailable++;
  const at = outcome?.rankPool?.asOf;
  if (at && now - Date.parse(at) >= RANK_POOL_CACHE_TTL_MS) stale++;
}
export function workerHolds(now = Date.now()) {
  roll(now);
  return { day, unavailable, stale };
}
