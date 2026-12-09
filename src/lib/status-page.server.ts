// Server fetcher for declared public Atom/RSS feeds on company status pages.
// Never guesses feed paths: only reads <link rel="alternate"> declared in the page HTML itself.
import type { StatusPageRecords } from "./scoring";
import {
  extractDeclaredFeedUrl,
  isSafePublicHttpsUrl,
  parseFeedDates,
  parseStatusFeed,
} from "./status-page";

const UA = "BoomerIndex admin@boomer-index.lovable.app";
const CACHE_MS = 6 * 3_600_000;
const MAX_CACHE_ENTRIES = 500;
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 6_000;

export type ChangelogFeedRecords = { url: string; feedUrl: string; dates: string[] };

const cache = new Map<string, { at: number; value: StatusPageRecords | null }>();
const changelogCache = new Map<string, { at: number; value: ChangelogFeedRecords | null }>();

function setBoundedCache<T>(
  map: Map<string, { at: number; value: T }>,
  key: string,
  value: T,
  now: number,
) {
  for (const [existingKey, entry] of map) {
    if (now - entry.at >= CACHE_MS) map.delete(existingKey);
  }
  if (map.size >= MAX_CACHE_ENTRIES && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { at: now, value });
}

async function fetchPublicText(
  initialUrl: string,
  accept: string,
  requiredOrigin?: string,
): Promise<{ finalUrl: string; text: string } | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let current = initialUrl;
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    if (!isSafePublicHttpsUrl(current)) return null;
    if (requiredOrigin) {
      try {
        if (new URL(current).origin !== requiredOrigin) return null;
      } catch {
        return null;
      }
    }
    let response: Response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        signal,
        headers: { "User-Agent": UA, Accept: accept },
      });
    } catch {
      return null;
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location || redirects === 3) return null;
      try {
        current = new URL(location, current).href;
      } catch {
        return null;
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > MAX_BYTES) {
      await response.body?.cancel();
      return null;
    }
    if (!response.body) {
      const text = await response.text();
      return text.length > MAX_BYTES ? null : { finalUrl: current, text };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) {
          await reader.cancel();
          return null;
        }
        text += decoder.decode(value, { stream: true });
      }
      return { finalUrl: current, text: text + decoder.decode() };
    } catch {
      return null;
    } finally {
      reader.releaseLock();
    }
  }
  return null;
}

export async function fetchStatusPageRecords(
  statusPageUrl: string,
  now = Date.now(),
): Promise<StatusPageRecords | null> {
  if (!isSafePublicHttpsUrl(statusPageUrl)) return null;
  const cacheKey = statusPageUrl.trim();
  const hit = cache.get(cacheKey);
  if (hit && now - hit.at < CACHE_MS) return hit.value;

  const page = await fetchPublicText(cacheKey, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8");
  if (!page) return null;

  const feedUrl = extractDeclaredFeedUrl(page.text, page.finalUrl);
  if (!feedUrl) {
    setBoundedCache(cache, cacheKey, null, now);
    return null;
  }

  let pageOrigin: string;
  try {
    pageOrigin = new URL(page.finalUrl).origin;
  } catch {
    return null;
  }
  const feed = await fetchPublicText(
    feedUrl,
    "application/atom+xml,application/rss+xml,application/xml,text/xml",
    pageOrigin,
  );
  if (!feed) return null;

  const outages = parseStatusFeed(feed.text, feed.finalUrl, now, page.finalUrl);
  const value: StatusPageRecords = {
    statusPageUrl: page.finalUrl,
    feedUrl: feed.finalUrl,
    outages,
  };
  setBoundedCache(cache, cacheKey, value, now);
  return value;
}

export async function fetchChangelogFeed(
  changelogUrl: string,
  now = Date.now(),
): Promise<ChangelogFeedRecords | null> {
  if (!isSafePublicHttpsUrl(changelogUrl)) return null;
  const cacheKey = changelogUrl.trim();
  const hit = changelogCache.get(cacheKey);
  if (hit && now - hit.at < CACHE_MS) return hit.value;

  const page = await fetchPublicText(cacheKey, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8");
  if (!page) return null;

  const feedUrl = extractDeclaredFeedUrl(page.text, page.finalUrl);
  if (!feedUrl) {
    setBoundedCache(changelogCache, cacheKey, null, now);
    return null;
  }

  let pageOrigin: string;
  try {
    pageOrigin = new URL(page.finalUrl).origin;
  } catch {
    return null;
  }
  const feed = await fetchPublicText(
    feedUrl,
    "application/atom+xml,application/rss+xml,application/xml,text/xml",
    pageOrigin,
  );
  if (!feed) return null;

  const dates = parseFeedDates(feed.text, now, 180);
  const value: ChangelogFeedRecords = {
    url: page.finalUrl,
    feedUrl: feed.finalUrl,
    dates,
  };
  setBoundedCache(changelogCache, cacheKey, value, now);
  return value;
}
