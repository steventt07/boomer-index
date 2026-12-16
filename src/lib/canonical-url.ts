// Canonical source URL normalization and deduplication. Pure: browser-safe, zero network/I/O.

const MOBILE_OR_AMP_HOST_PREFIX_RE = /^(?:www|m|mobile|amp)\./i;
const MULTI_LEVEL_TLD_RE = /^(?:co|com|org|net|ac|gov|edu|ne|or)\.[a-z]{2}$/i;
const TRACKING_PARAM_RE = /^(?:utm_.*|fbclid|gclid)$/i;

function stripHostPrefixes(hostname: string): string {
  let host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  while (MOBILE_OR_AMP_HOST_PREFIX_RE.test(host)) {
    const rest = host.replace(MOBILE_OR_AMP_HOST_PREFIX_RE, "");
    const labels = rest.split(".").filter(Boolean);
    if (labels.length < 2 || MULTI_LEVEL_TLD_RE.test(rest)) break;
    host = rest;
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
 * Normalizes a source URL for deduplication: lowercases scheme & host, strips `www.`/`m.`/`mobile.`/`amp.`
 * prefixes, strips `/amp` and trailing slashes, drops `utm_*`/`fbclid`/`gclid` query params, and drops fragments.
 */
export function canonicalSourceUrl(raw: string): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    const host = stripHostPrefixes(parsed.hostname);
    const port = parsed.port ? `:${parsed.port}` : "";
    const pathname = normalizePathname(parsed.pathname);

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
    if (/^(?:m|mobile|amp)\./i.test(host)) score += 4;
    else if (/^www\./i.test(host)) score += 1;
    if (/\/amp\/?$/i.test(parsed.pathname)) score += 3;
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
