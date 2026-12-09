// Browser-safe recent-search history persisted in localStorage. SSR returns [].
const STORAGE_KEY = "boomer-index-recent-v1";
const MAX_RECENT = 5;

export type RecentSearch = {
  domain: string;
  name: string;
  score: number | null;
  incomplete: boolean;
};

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readRecentSearches(): RecentSearch[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: RecentSearch[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      if (typeof r["domain"] !== "string" || typeof r["name"] !== "string") continue;
      valid.push({
        domain: r["domain"].trim().toLowerCase(),
        name: r["name"].trim() || r["domain"],
        score: typeof r["score"] === "number" && Number.isFinite(r["score"]) ? r["score"] : null,
        incomplete: Boolean(r["incomplete"]),
      });
    }
    return valid.slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function recordRecentSearch(entry: RecentSearch): RecentSearch[] {
  const cleanDomain = entry.domain.trim().toLowerCase();
  if (!cleanDomain) return readRecentSearches();
  const normalized: RecentSearch = {
    domain: cleanDomain,
    name: entry.name.trim() || cleanDomain,
    score: entry.incomplete ? null : entry.score,
    incomplete: entry.incomplete,
  };
  const next = [
    normalized,
    ...readRecentSearches().filter((item) => item.domain !== cleanDomain),
  ].slice(0, MAX_RECENT);
  const store = storage();
  if (store) {
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore storage quota / privacy errors */
    }
  }
  return next;
}

export function clearRecentSearches(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
