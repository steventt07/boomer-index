/** Counts scheduled company reservations per UTC day, independently of request costs. */
export const AUTO_SCORE_MAX = 1000;

export function autoScoreConfig(raw: string | undefined) {
  const value = raw?.trim();
  if (!value) return { cap: AUTO_SCORE_MAX, source: "default" as const };
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    return { cap: 0, source: "invalid" as const };
  return {
    cap: Math.min(AUTO_SCORE_MAX, Number(value)),
    source: Number(value) > AUTO_SCORE_MAX ? ("clamped" as const) : ("configured" as const),
  };
}
export function autoScoreDailyCap(raw: string | undefined) {
  return autoScoreConfig(raw).cap;
}
