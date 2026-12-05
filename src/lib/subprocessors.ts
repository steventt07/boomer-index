import type { BoomerResult } from "./scoring";

export type SubprocessorVendor = { name: string; key: string; purpose?: string; location?: string };
export type ParsedList = { vendors: SubprocessorVendor[] };

// Exact identities only. Cloud products below are the explicitly allowed parent-score aliases.
// Google Cloud uses google.com, verified against the saved Google lookup (not Alphabet's abc.xyz).
export const VENDOR_DOMAINS: Record<string, string> = {
  "amazon web services": "amazon.com", aws: "amazon.com",
  "microsoft azure": "microsoft.com", microsoft: "microsoft.com",
  "google cloud": "google.com", "google cloud platform": "google.com", gcp: "google.com",
  cloudflare: "cloudflare.com", snowflake: "snowflake.com", twilio: "twilio.com",
  datadog: "datadoghq.com", mongodb: "mongodb.com", atlassian: "atlassian.com",
  github: "github.com", stripe: "stripe.com", zendesk: "zendesk.com", hubspot: "hubspot.com",
  salesforce: "salesforce.com", okta: "okta.com", pagerduty: "pagerduty.com", sentry: "sentry.io",
  fastly: "fastly.com", akamai: "akamai.com", elastic: "elastic.co", elasticsearch: "elastic.co", databricks: "databricks.com",
  openai: "openai.com", anthropic: "anthropic.com", slack: "slack.com", zoom: "zoom.us",
  docusign: "docusign.com", workday: "workday.com", servicenow: "servicenow.com",
  confluent: "confluent.io", "new relic": "newrelic.com", splunk: "splunk.com", mailchimp: "mailchimp.com",
};

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…",
  copy: "©", reg: "®", trade: "™", bull: "•", middot: "·", laquo: "«", raquo: "»", sol: "/",
};
// HTML's Latin-1 named entities, also usable without a browser DOM on the server.
const accents = [
  ["Agrave", "À"], ["Aacute", "Á"], ["Acirc", "Â"], ["Atilde", "Ã"], ["Auml", "Ä"], ["Aring", "Å"],
  ["AElig", "Æ"], ["Ccedil", "Ç"], ["Egrave", "È"], ["Eacute", "É"], ["Ecirc", "Ê"], ["Euml", "Ë"],
  ["Igrave", "Ì"], ["Iacute", "Í"], ["Icirc", "Î"], ["Iuml", "Ï"], ["Ntilde", "Ñ"], ["Ograve", "Ò"],
  ["Oacute", "Ó"], ["Ocirc", "Ô"], ["Otilde", "Õ"], ["Ouml", "Ö"], ["Oslash", "Ø"], ["Ugrave", "Ù"],
  ["Uacute", "Ú"], ["Ucirc", "Û"], ["Uuml", "Ü"], ["Yacute", "Ý"], ["THORN", "Þ"], ["ETH", "Ð"],
];
for (const [name, value] of accents) {
  if (name && value) { ENTITIES[name] = value; ENTITIES[name.toLowerCase()] = value.toLowerCase(); }
}
ENTITIES["szlig"] = "ß";
ENTITIES["yuml"] = "ÿ";

function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (whole: string, entity: string) => {
    if (!entity.startsWith("#")) return ENTITIES[entity] ?? whole;
    const hex = /^#x/i.test(entity);
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}

function cleanText(text: string): string {
  return decodeEntities(text.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, ""))
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/\[(?:\d+|\^[^\]]+)\]|[¹²³⁴⁵⁶⁷⁸⁹⁰]/g, "")
    .replace(/[*`~]|(?<!\w)_{1,2}|_{1,2}(?!\w)/g, "")
    .replace(/\s+/g, " ").trim();
}

export function normalizeVendor(name: string): string {
  let key = cleanText(name).toLowerCase();
  while (/\([^()]*\)/.test(key)) key = key.replace(/\([^()]*\)/g, " ");
  key = key.replace(/\b(?:dba|d[./]?\s*b[./]?\s*a)\b.*$/i, "")
    .replace(/\./g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const legal = /(?:^|\s)(?:inc|llc|ltd|limited|gmbh|corp|corporation|co|plc|sa|ag|pty|bv|lp|pbc|pte|srl|spa|nv|kk|oy|ab)$/;
  while (legal.test(key)) key = key.replace(legal, "").trim();
  return key;
}

const SUBPROCESSOR_HEADING = /\bsub[-\s]?processors?\b/i;
const VENDOR_HEADER = /entity|vendor|sub-?processor|sub processor|provider|company|name|service provider/i;
const PURPOSE_HEADER = /purpose|service|function|description|processing/i;
const LOCATION_HEADER = /location|country|region|jurisdiction|hosting/i;
const BOILERPLATE = /^(?:n\/?a|none|not applicable|affiliates?|last updated\b.*|subscribe\b.*|cookie\b.*|consent\b.*|accept (?:all|cookies).*|manage (?:cookies|preferences).*|privacy (?:policy|notice)|terms(?: of (?:use|service))?|home|menu|navigation|contact(?: us)?|log in|sign in|sign up|learn more)$/i;

function addVendor(map: Map<string, SubprocessorVendor>, name: string, purpose?: string, location?: string) {
  name = cleanText(name);
  const key = normalizeVendor(name);
  if (!key || name.length > 80 || BOILERPLATE.test(name) || /^(?:entity|vendor|sub[- ]?processors?|company|name|service provider)$/i.test(name)) return;
  const previous = map.get(key);
  const tidy = (value?: string) => { const text = cleanText(value ?? ""); return text && !BOILERPLATE.test(text) ? text : null; };
  const p = previous?.purpose ?? tidy(purpose);
  const l = previous?.location ?? tidy(location);
  map.set(key, { name: previous?.name ?? name, key, ...(p ? { purpose: p } : {}), ...(l ? { location: l } : {}) });
}

function tableRows(rows: string[][], map: Map<string, SubprocessorVendor>) {
  // Find the first header, even after a caption/title row. Prefer Entity/Name over Service Provider.
  let headerIndex = -1;
  let vendorColumn = -1;
  for (const [index, row] of rows.entries()) {
    const preferred = row.findIndex((cell) => /^(?:entity|vendor(?: name)?|company(?: name)?|name|sub[- ]?processors?(?: name)?)$/i.test(cell));
    const column = preferred >= 0 ? preferred : row.findIndex((cell) => VENDOR_HEADER.test(cell));
    if (column >= 0) { headerIndex = index; vendorColumn = column; break; }
  }
  const header = rows[headerIndex];
  if (!header) return;
  const purposeColumn = header.findIndex((cell, index) => index !== vendorColumn && PURPOSE_HEADER.test(cell));
  const locationColumn = header.findIndex((cell, index) => index !== vendorColumn && LOCATION_HEADER.test(cell));
  for (const row of rows.slice(headerIndex + 1)) {
    const name = row[vendorColumn];
    if (name) addVendor(map, name, row[purposeColumn], row[locationColumn]);
  }
}

function bullet(text: string, map: Map<string, SubprocessorVendor>) {
  const parts = cleanText(text).split(/\s+[—–]\s+|\s+-\s+|:\s+/);
  const name = parts[0];
  if (name) addVendor(map, name, parts.slice(1).join(" — "));
}

function finish(map: Map<string, SubprocessorVendor>): ParsedList {
  return { vendors: map.size >= 3 ? [...map.values()] : [] };
}

// Small structural HTML reader: never executes markup, fetches URLs, or needs DOMParser.
type HtmlNode = { tag: string; children: Array<HtmlNode | string> };
const IGNORED_TAGS = new Set(["script", "style", "nav", "footer", "head", "template", "noscript", "svg", "sup"]);
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
function htmlTree(html: string): HtmlNode {
  const root: HtmlNode = { tag: "root", children: [] };
  const stack = [root];
  for (const token of html.match(/<!--[\s\S]*?-->|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</g) ?? []) {
    if (/^<!/.test(token)) continue;
    const match = token.match(/^<\s*(\/?)\s*([a-z][\w:-]*)/i);
    const parent = stack[stack.length - 1];
    if (!parent) continue;
    if (!match) { parent.children.push(token); continue; }
    const tag = match[2]?.toLowerCase();
    if (!tag) continue;
    if (match[1]) {
      for (let index = stack.length - 1; index > 0; index--) {
        if (stack[index]?.tag === tag) { stack.length = index; break; }
      }
    } else {
      const node: HtmlNode = { tag, children: [] };
      parent.children.push(node);
      if (!VOID_TAGS.has(tag) && !/\/\s*>$/.test(token)) stack.push(node);
    }
  }
  return root;
}
function nodeText(node: HtmlNode | string): string {
  if (typeof node === "string") return node;
  if (IGNORED_TAGS.has(node.tag)) return "";
  if (node.tag === "br") return " ";
  return node.children.map(nodeText).join("");
}
function descendants(node: HtmlNode, tag: string): HtmlNode[] {
  return node.children.flatMap((child) => typeof child === "string" || IGNORED_TAGS.has(child.tag) ? [] : child.tag === tag ? [child] : descendants(child, tag));
}

export function parseSubprocessorHtml(html: string): ParsedList {
  const map = new Map<string, SubprocessorVendor>();
  let inSubprocessors = false;
  const walk = (node: HtmlNode) => {
    if (IGNORED_TAGS.has(node.tag)) return;
    if (/^h[1-6]$/.test(node.tag)) inSubprocessors = SUBPROCESSOR_HEADING.test(cleanText(nodeText(node)));
    if (node.tag === "table") {
      tableRows(descendants(node, "tr").map((row) => row.children
        .filter((cell): cell is HtmlNode => typeof cell !== "string" && /^(?:td|th)$/.test(cell.tag))
        .map((cell) => cleanText(nodeText(cell)))), map);
      return;
    }
    if (node.tag === "ul" && inSubprocessors) {
      for (const child of node.children) if (typeof child !== "string" && child.tag === "li") bullet(nodeText(child), map);
      return;
    }
    for (const child of node.children) if (typeof child !== "string") walk(child);
  };
  walk(htmlTree(html));
  return finish(map);
}

function markdownCells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cleanText(cell.replace(/\\\|/g, "|")));
}

export function parseSubprocessorMarkdown(md: string): ParsedList {
  const map = new Map<string, SubprocessorVendor>();
  const lines = md.split(/\r?\n/);
  let inSubprocessors = false;
  let fence = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+)/)?.[1];
    const setext = /^\s*(?:={3,}|-{3,})\s*$/.test(lines[index + 1] ?? "");
    if (heading || setext) { inSubprocessors = SUBPROCESSOR_HEADING.test(cleanText(heading ?? line)); if (setext) index++; continue; }
    if (line.includes("|") && markdownCells(lines[index + 1] ?? "").every((cell) => /^:?-{3,}:?$/.test(cell)) && (lines[index + 1] ?? "").includes("|")) {
      const rows = [markdownCells(line)];
      index += 2;
      while (index < lines.length && (lines[index] ?? "").includes("|")) { rows.push(markdownCells(lines[index] ?? "")); index++; }
      index--;
      tableRows(rows, map);
      continue;
    }
    const item = line.match(/^\s*[-*+]\s+(.+)/)?.[1];
    if (inSubprocessors && item) bullet(item, map);
  }
  return finish(map);
}

// Redirects may canonicalize the path, but must stay on the same approved hosts.
export function isAllowedSubprocessorHost(url: string, companyDomain: string): boolean {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return false;
    const company = companyDomain.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    if (!/^[a-z\d](?:[a-z\d.-]*[a-z\d])?\.[a-z]{2,}$/.test(company) || company.includes("..")) return false;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (host === company || host.endsWith(`.${company}`)) return true;
    if (host === "safebase.io" || host.endsWith(".safebase.io")) return true;
    if (host === "app.drata.com") return /^\/trust(?:\/|$)/i.test(parsed.pathname);
    // A trust-like hostname alone does not establish a known provider.
    return false;
  } catch { return false; }
}

export function looksLikeSubprocessorUrl(url: string, companyDomain: string): boolean {
  if (!isAllowedSubprocessorHost(url, companyDomain)) return false;
  try {
    const parsed = new URL(url);
    // A query or fragment mentioning sub-processors does not identify a list page.
    return /(?:^|[^a-z])(?:sub-?processors?(?:-list)?|data-processors)(?:[^a-z]|$)/i.test(decodeURIComponent(`${parsed.hostname}${parsed.pathname}`));
  } catch { return false; }
}

export function summarizeSubprocessors(vendors: Array<{ name: string; score: number | null; recentBreach: boolean; kev: boolean }>): string {
  const scored = vendors.filter((vendor) => typeof vendor.score === "number" && Number.isFinite(vendor.score));
  // A positive breach flag comes from a saved lookup even if that score was incomplete.
  // KEV membership alone is not evidence that a vendor's breach history was checked.
  const breaches = vendors.filter((vendor) => vendor.recentBreach).length;
  const parts = [`Relies on ${vendors.length} sub-processor${vendors.length === 1 ? "" : "s"}`];
  if (breaches) parts.push(`${breaches} had breaches in the last 24 months`);
  else if (scored.length) parts.push(`none of the ${scored.length} scored vendor${scored.length === 1 ? "" : "s"} had breaches in the last 24 months`);
  if (scored.length) {
    const average = Math.round(scored.reduce((sum, vendor) => sum + (vendor.score ?? 0) / scored.length, 0));
    parts.push(`average vendor score ${average} (across ${scored.length} scored vendors)`);
  }
  return parts.join("; ");
}

export function flagVendorFromResult(result: BoomerResult | null, now: number): { score: number | null; recentBreach: boolean } {
  const score = result && !result.incomplete && typeof result.score === "number" && Number.isFinite(result.score) ? result.score : null;
  const recentBreach = result?.metrics.find((metric) => metric.key === "security")?.signals.some(({ text }) => {
    if (!/^(?:Disclosed incident\b|News:|SEC filing\b)/.test(text)) return false;
    const date = text.match(/\((\d{4}-\d{2}-\d{2})(?:T[^)]*)?\)/)?.[1];
    if (!date) return false;
    const timestamp = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date
      && timestamp <= now && now - timestamp <= 730 * 86_400_000;
  }) ?? false;
  return { score, recentBreach };
}