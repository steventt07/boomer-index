// Pure status-page HTML feed discovery and Atom/RSS outage parsing. Browser-safe, no I/O.
import type { StatusPageOutage } from "./scoring";
import { parseStrictDay, strictDayToUtcMs } from "./strict-date";

const DAY_MS = 86_400_000;
const STATUS_WINDOW_DAYS = 730;
const MAX_OUTAGES = 50;
const MAINTENANCE_RE =
  /\b(?:scheduled\s+maintenance|maintenance\s+window|planned\s+maintenance)\b/i;
const MAJOR_RE = /\b(?:major|critical|outage|down|unavailable|severe|widespread)\b/i;
const IP_V4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

function decodeXml(value: string): string {
  const withoutCdata = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return withoutCdata
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code: string) => {
      const lower = code.toLowerCase();
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      if (lower === "nbsp") return " ";
      const radix = lower.startsWith("#x") ? 16 : 10;
      const point = Number.parseInt(lower.slice(radix === 16 ? 2 : 1), radix);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : entity;
    })
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isSafePublicHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.port && parsed.port !== "443") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || host === "localhost" || /\.(?:local|internal)$/.test(host)) return false;
    if (host.includes(":") || host.startsWith("[") || IP_V4_RE.test(host)) return false;
    return DOMAIN_RE.test(host);
  } catch {
    return false;
  }
}

function readAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = re.exec(tag);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw ? decodeXml(raw) : null;
}

export function extractDeclaredFeedUrl(html: string, pageUrl: string): string | null {
  if (!isSafePublicHttpsUrl(pageUrl)) return null;
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return null;
  }

  let rssFallback: string | null = null;
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    const rel = readAttr(tag, "rel");
    const type = readAttr(tag, "type")?.split(";")[0]?.trim().toLowerCase();
    const href = readAttr(tag, "href");
    if (!rel || !type || !href) continue;
    if (!/\balternate\b/i.test(rel)) continue;
    if (type !== "application/atom+xml" && type !== "application/rss+xml") continue;

    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.origin !== base.origin || !isSafePublicHttpsUrl(resolved.href)) continue;
    if (type === "application/atom+xml") return resolved.href;
    if (!rssFallback) rssFallback = resolved.href;
  }
  return rssFallback;
}

function resolveItemUrl(
  raw: string | null,
  feedUrl: string,
  statusPageUrl?: string,
): string | null {
  const tryHttp = (candidate: string, base?: URL): string | null => {
    try {
      const parsed = base ? new URL(candidate, base) : new URL(candidate);
      return /^https?:$/i.test(parsed.protocol) ? parsed.href : null;
    } catch {
      return null;
    }
  };
  let base: URL | undefined;
  try {
    base = new URL(feedUrl);
  } catch {
    base = undefined;
  }
  if (raw) {
    const resolved = tryHttp(raw, base);
    if (resolved) return resolved;
  }
  if (statusPageUrl && isSafePublicHttpsUrl(statusPageUrl)) return statusPageUrl;
  return isSafePublicHttpsUrl(feedUrl) ? feedUrl : null;
}

export function parseStatusFeed(
  xml: string,
  feedUrl: string,
  now: number,
  statusPageUrl?: string,
): StatusPageOutage[] {
  const outages: StatusPageOutage[] = [];
  const seen = new Set<string>();

  const pushEntry = (
    titleRaw: string | undefined,
    dateRaw: string | undefined,
    linkRaw: string | null,
  ) => {
    const title = titleRaw ? decodeXml(titleRaw) : "";
    const dateValue = dateRaw ? decodeXml(dateRaw) : "";
    if (!title || !dateValue || MAINTENANCE_RE.test(title)) return;
    const isoDate = parseStrictDay(dateValue, now);
    const ts = strictDayToUtcMs(isoDate);
    if (!isoDate || ts === null || now - ts > STATUS_WINDOW_DAYS * DAY_MS) return;
    const sourceUrl = resolveItemUrl(linkRaw, feedUrl, statusPageUrl);
    if (!sourceUrl) return;
    const dedupeKey = `${sourceUrl}|${isoDate}|${title.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    outages.push({
      date: isoDate,
      summary: title,
      sourceUrl,
      severity: MAJOR_RE.test(title) ? "major" : "minor",
    });
  };

  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi)) {
    const body = match[1] ?? "";
    const title = body.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
    const date =
      body.match(/<published\b[^>]*>([\s\S]*?)<\/published\s*>/i)?.[1] ??
      body.match(/<updated\b[^>]*>([\s\S]*?)<\/updated\s*>/i)?.[1];
    const linkTags = [...body.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
    const preferredLink =
      linkTags.find((tag) => /\balternate\b/i.test(readAttr(tag, "rel") ?? "")) ?? linkTags[0];
    const href = preferredLink ? readAttr(preferredLink, "href") : null;
    pushEntry(title, date, href);
  }

  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const body = match[1] ?? "";
    const title = body.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
    const date =
      body.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate\s*>/i)?.[1] ??
      body.match(/<dc:date\b[^>]*>([\s\S]*?)<\/dc:date\s*>/i)?.[1];
    const linkRaw = body.match(/<link\b[^>]*>([\s\S]*?)<\/link\s*>/i)?.[1];
    pushEntry(title, date, linkRaw ? decodeXml(linkRaw) : null);
  }

  return outages.sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_OUTAGES);
}

export function parseFeedDates(xml: string, now: number, windowDays = 180): string[] {
  const seen = new Set<string>();
  const addDate = (dateRaw: string | undefined) => {
    const dateValue = dateRaw ? decodeXml(dateRaw) : "";
    if (!dateValue) return;
    const ts = Date.parse(dateValue);
    if (!Number.isFinite(ts) || ts > now + DAY_MS || now - ts > windowDays * DAY_MS) return;
    seen.add(new Date(ts).toISOString());
  };

  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry\s*>/gi)) {
    const body = match[1] ?? "";
    addDate(
      body.match(/<published\b[^>]*>([\s\S]*?)<\/published\s*>/i)?.[1] ??
        body.match(/<updated\b[^>]*>([\s\S]*?)<\/updated\s*>/i)?.[1],
    );
  }

  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const body = match[1] ?? "";
    addDate(
      body.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate\s*>/i)?.[1] ??
        body.match(/<dc:date\b[^>]*>([\s\S]*?)<\/dc:date\s*>/i)?.[1],
    );
  }

  return [...seen].sort((a, b) => a.localeCompare(b));
}
