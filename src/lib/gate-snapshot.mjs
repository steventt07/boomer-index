// The Action uses this module directly on Node without transpilation.
export const RANK_POOL_CACHE_TTL_MS = 60_000;
export function freshPool(asOf, now = Date.now()) {
  if (typeof asOf !== "string") return false;
  const age = now - Date.parse(asOf);
  return age >= 0 && age < RANK_POOL_CACHE_TTL_MS;
}
