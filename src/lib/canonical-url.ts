// Canonical source URL normalization and deduplication. Pure: browser-safe, zero network/I/O.

const MOBILE_OR_AMP_HOST_PREFIX_RE = /^(?:www|m|mobile|amp)\./i;
const MULTI_LEVEL_TLD_RE = /^(?:co|com|org|net|ac|gov|edu|ne|or)\.[a-z]{2}$/i;
const TRACKING_PARAM_RE = /^(?:utm_.*|fbclid|gclid)$/i;
const ARTICLESHOW_ID_RE = /\/(?:amp_)?articleshow\/(\d+)(?:\.cms)?$/i;

const HOST_ALIASES: Record<string, string> = {
  "m.economictimes.com": "economictimes.indiatimes.com",
  "mobile.economictimes.com": "economictimes.indiatimes.com",
  "amp.economictimes.com": "economictimes.indiatimes.com",
  "economictimes.com": "economictimes.indiatimes.com",
  "m.timesofindia.com": "timesofindia.indiatimes.com",
  "mobile.timesofindia.com": "timesofindia.indiatimes.com",
  "amp.timesofindia.com": "timesofindia.indiatimes.com",
  "timesofindia.com": "timesofindia.indiatimes.com",
  "mobile.nytimes.com": "nytimes.com",
  "m.nytimes.com": "nytimes.com",
  "amp.nytimes.com": "nytimes.com",
  "m.bbc.co.uk": "bbc.com",
  "mobile.bbc.co.uk": "bbc.com",
  "amp.bbc.co.uk": "bbc.com",
  "bbc.co.uk": "bbc.com",
  "m.bbc.com": "bbc.com",
  "amp.bbc.com": "bbc.com",
  "amp.cnn.com": "cnn.com",
  "edition.cnn.com": "cnn.com",
  "m.cnn.com": "cnn.com",
  "mobile.cnn.com": "cnn.com",
  "amp.theguardian.com": "theguardian.com",
  "m.theguardian.com": "theguardian.com",
  "mobile.reuters.com": "reuters.com",
  "m.reuters.com": "reuters.com",
  "uk.reuters.com": "reuters.com",
  "in.reuters.com": "reuters.com",
  "theregister.co.uk": "theregister.com",
  "m.theregister.com": "theregister.com",
  "m.cnbc.com": "cnbc.com",
  "amp.cnbc.com": "cnbc.com",
  "m.forbes.com": "forbes.com",
  "amp.forbes.com": "forbes.com",
  "m.wsj.com": "wsj.com",
  "amp.wsj.com": "wsj.com",
  "m.washingtonpost.com": "washingtonpost.com",
  "amp.washingtonpost.com": "washingtonpost.com",
  "m.businessinsider.com": "businessinsider.com",
  "amp.businessinsider.com": "businessinsider.com",
  "m.zdnet.com": "zdnet.com",
  "amp.zdnet.com": "zdnet.com",
  "m.livemint.com": "livemint.com",
  "m.moneycontrol.com": "moneycontrol.com",
  "m.indiatimes.com": "indiatimes.com",
};

function stripHostPrefixes(hostname: string): string {
  let host = hostname;
  while (MOBILE_OR_AMP_HOST_PREFIX_RE.test(host)) {
    const rest = host.replace(MOBILE_OR_AMP_HOST_PREFIX_RE, "");
    const labels = rest.split(".").filter(Boolean);
    if (labels.length < 2 || MULTI_LEVEL_TLD_RE.test(rest)) break;
    host = rest;
  }
  return host;
}

function normalizeHost(hostname: string): string {
  let host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (Object.hasOwn(HOST_ALIASES, host)) {
    host = HOST_ALIASES[host]!;
  }
  host = stripHostPrefixes(host);
  if (Object.hasOwn(HOST_ALIASES, host)) {
    host = HOST_ALIASES[host]!;
  }
  return host;
}

function normalizePathname(pathname: string): string {
  let path = pathname.replace(/\/+$/, "");
  if (/\/amp$/i.test(path)) {
    path = path.slice(0, -4).replace(/\/+$/, "");
  }
  return path;
}

/**
 * Normalizes a source URL for deduplication: lowercases scheme & host, resolves known mobile/AMP
 * alias hosts, strips `www.`/`m.`/`mobile.`/`amp.` prefixes, collapses same-publisher `articleshow`
 * numeric IDs, strips `/amp` and trailing slashes, drops `utm_*`/`fbclid`/`gclid` query params, and
 * drops fragments.
 */
export function canonicalSourceUrl(raw: string): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    const host = normalizeHost(parsed.hostname);
    const port = parsed.port ? `:${parsed.port}` : "";
    const pathname = normalizePathname(parsed.pathname);

    const articleShowMatch = ARTICLESHOW_ID_RE.exec(pathname);
    if (articleShowMatch) {
      return `${protocol}//${host}${port}/articleshow/${articleShowMatch[1]}`;
    }

    const keptParams: Array<[string, string]> = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      if (TRACKING_PARAM_RE.test(k)) continue;
      keptParams.push([k, v]);
    }
    keptParams.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    const search = keptParams.length ? `?${new URLSearchParams(keptParams).toString()}` : "";

    return `${protocol}//${host}${port}${pathname}${search}`;
  } catch {
    return trimmed.toLowerCase().replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

function urlCleanlinessScore(raw: string): number {
  let score = 0;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const bare = host.replace(/^www\./, "");
    if (/^(?:m|mobile|amp)\./i.test(host)) score += 4;
    else if (/^www\./i.test(host)) score += 1;
    if (Object.hasOwn(HOST_ALIASES, host) || Object.hasOwn(HOST_ALIASES, bare)) score += 2;
    if (/\/amp\/?$/i.test(parsed.pathname)) score += 3;
    if (/\/amp_articleshow\//i.test(parsed.pathname)) score += 3;
    for (const key of parsed.searchParams.keys()) {
      if (TRACKING_PARAM_RE.test(key)) score += 2;
    }
    if (parsed.hash) score += 1;
  } catch {
    score += 10;
  }
  return score;
}

/**
 * Deduplicates URLs by `canonicalSourceUrl`, preserving first-seen order while preferring cleaner
 * non-mobile, non-AMP, tracking-free URLs when two variants share the same canonical key.
 */
export function dedupeSourceUrls(
  urls: readonly (string | null | undefined)[],
  excludeUrls?: readonly (string | null | undefined)[],
): string[] {
  const excluded = new Set<string>();
  for (const raw of excludeUrls ?? []) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    excluded.add(canonicalSourceUrl(raw));
  }

  const order: string[] = [];
  const chosenByKey = new Map<string, string>();
  for (const raw of urls) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = canonicalSourceUrl(trimmed);
    if (!key || excluded.has(key)) continue;
    const prev = chosenByKey.get(key);
    if (!prev) {
      order.push(key);
      chosenByKey.set(key, trimmed);
      continue;
    }
    const candScore = urlCleanlinessScore(trimmed);
    const prevScore = urlCleanlinessScore(prev);
    if (candScore < prevScore || (candScore === prevScore && trimmed.length < prev.length)) {
      chosenByKey.set(key, trimmed);
    }
  }

  return order.map((key) => chosenByKey.get(key)!);
}
