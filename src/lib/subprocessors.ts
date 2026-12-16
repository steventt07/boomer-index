import type { BoomerResult } from "./scoring";
import { parseStrictDay, strictDayToUtcMs } from "./strict-date";

const DAY_MS = 86_400_000;
const FIVE_YEARS_DAYS = 1825;
const STRICT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type HackSeverity = "critical" | "high" | "moderate" | "low";
export const SUBPROCESSOR_MAX_POINTS = 25;
export const HACK_SEVERITY_LABELS: Record<HackSeverity, string> = {
  critical: "Critical hack",
  high: "High hack",
  moderate: "Moderate hack",
  low: "Low incident",
};

export type SubprocessorVendor = { name: string; key: string; purpose?: string; location?: string };
export type ParsedList = { vendors: SubprocessorVendor[] };
export type SubprocessorBreachSignal = {
  vendorName: string;
  vendorDomain: string;
  vendorScore: number | null;
  purpose?: string;
  severity: HackSeverity;
  severityReason: string;
  incidentDate: string;
  incidentSummary: string;
  sourceUrl: string;
  breachCount24m: number;
  points: number;
};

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
  vercel: "vercel.com", supabase: "supabase.com", linear: "linear.app", figma: "figma.com",
  notion: "notion.so", intercom: "intercom.com", launchdarkly: "launchdarkly.com", algolia: "algolia.com",
  braze: "braze.com", mixpanel: "mixpanel.com", amplitude: "amplitude.com", posthog: "posthog.com",
  fullstory: "fullstory.com", adobe: "adobe.com", oracle: "oracle.com", ibm: "ibm.com",
  cisco: "cisco.com", crowdstrike: "crowdstrike.com", snyk: "snyk.io", vanta: "vanta.com",
  drata: "drata.com", netlify: "netlify.com", digitalocean: "digitalocean.com", render: "render.com",
  neon: "neon.tech", upstash: "upstash.com", pinecone: "pinecone.io", cohere: "cohere.com",
  mistral: "mistral.ai", "hugging face": "huggingface.co", huggingface: "huggingface.co", replicate: "replicate.com",
  plaid: "plaid.com", adyen: "adyen.com", paypal: "paypal.com", box: "box.com",
  dropbox: "dropbox.com", asana: "asana.com", gitlab: "gitlab.com", circleci: "circleci.com",
  hashicorp: "hashicorp.com", grafana: "grafana.com", resend: "resend.com", planetscale: "planetscale.com",
  "cockroach labs": "cockroachlabs.com", cockroachlabs: "cockroachlabs.com",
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
const UNNAMED_PLACEHOLDER =
  /^(?:n\/?a|none|not\s+applicable|tbd|tba|unknown|unspecified|unlisted|redacted|confidential|various|multiple|other|others|none\s+disclosed|no\s+sub[-\s]?processors?|pending|placeholder|third[-\s]?part(?:y|ies)|affiliates?|subsidiaries)$/i;
const GENERIC_COMPANY_WORDS = new Set([
  "a", "an", "and", "or", "the", "of", "for", "with", "via",
  "ai", "ml", "llm", "genai", "generative", "cloud", "saas", "paas", "iaas", "it",
  "web", "data", "hosting", "infrastructure", "analytics", "telemetry", "monitoring",
  "logging", "security", "authentication", "identity", "payment", "payments", "billing",
  "messaging", "email", "sms", "notification", "notifications", "communication",
  "communications", "marketing", "advertising", "crm", "erp", "hr", "support",
  "customer", "customers", "helpdesk", "ticketing", "storage", "backup", "cdn",
  "network", "networking", "compute", "database", "search", "translation",
  "transcription", "voice", "video", "media", "content", "automation", "workflow",
  "integration", "integrations", "software", "application", "applications", "managed",
  "professional", "consulting", "advisory", "technical", "external", "internal",
  "third", "party", "third-party", "global", "regional", "local", "primary",
  "secondary", "other", "various", "multiple", "additional", "designated",
  "approved", "authorized", "sub", "service", "services", "business", "enterprise",
  "platform", "platforms", "system", "systems", "tool", "tools", "digital", "online",
  "virtual", "remote", "affiliated", "affiliate", "related", "contracted",
  "selected", "certain", "applicable", "relevant", "general", "standard", "core",
  "specialized", "custom", "private", "public", "shared", "dedicated", "model",
  "models", "delivery", "processing", "provider", "providers", "vendor", "vendors",
  "partner", "partners", "processor", "processors", "subprocessor", "subprocessors",
  "sub-processor", "sub-processors", "contractor", "contractors", "subcontractor",
  "subcontractors", "consultant", "consultants", "supplier", "suppliers", "agent",
  "agents", "entity", "entities", "company", "companies", "organization",
  "organizations", "firm", "firms", "parties", "solution", "solutions",
]);
const GENERIC_ROLE_END =
  /^(?:provider|providers|vendor|vendors|service|services|partner|partners|processor|processors|subprocessor|subprocessors|sub-processor|sub-processors|contractor|contractors|consultant|consultants|supplier|suppliers|entity|entities|company|companies|party|parties)$/i;
const LOWERCASE_GENERIC_TAIL = /\b(?:provider|providers|vendor|vendors|service|services|partner|partners)$/;

/** True when a sub-processor row names a specific vendor rather than a generic placeholder or descriptor. */
export function isNamedCompany(name: string): boolean {
  const clean = cleanText(name);
  if (!clean || clean.length < 2 || clean.length > 80) return false;
  if (BOILERPLATE.test(clean) || UNNAMED_PLACEHOLDER.test(clean)) return false;

  const words = clean
    .replace(/[.,;:()[\]/]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return false;

  const lastWord = words[words.length - 1] ?? "";
  if (
    GENERIC_ROLE_END.test(lastWord) &&
    words.every((w) => GENERIC_COMPANY_WORDS.has(w.toLowerCase()))
  ) {
    return false;
  }

  // Also reject multi-word all-lowercase generic phrases ending in provider/vendor/service(s)/partner(s).
  if (!/[A-Z0-9]/.test(clean) && words.length >= 2 && LOWERCASE_GENERIC_TAIL.test(clean)) {
    return false;
  }

  return true;
}

function addVendor(map: Map<string, SubprocessorVendor>, name: string, purpose?: string, location?: string) {
  name = cleanText(name);
  if (!isNamedCompany(name)) return;
  const key = normalizeVendor(name);
  if (!key || /^(?:entity|vendor|sub[- ]?processors?|company|name|service provider)$/i.test(name)) return;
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

export function summarizeSubprocessors(
  vendors: Array<{ name: string; score: number | null; recentBreach: boolean; kev: boolean; hackPoints?: number | undefined }>,
): string {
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
  const rawHackPoints = vendors.reduce(
    (sum, vendor) => sum + (typeof vendor.hackPoints === "number" && Number.isFinite(vendor.hackPoints) && vendor.hackPoints > 0 ? vendor.hackPoints : 0),
    0,
  );
  const totalHackPoints = Math.min(SUBPROCESSOR_MAX_POINTS, Math.round(rawHackPoints));
  if (totalHackPoints > 0) parts.push(`+${totalHackPoints} Security posture pts`);
  return parts.join("; ");
}

function parseStrictUtcDay(date: string, now?: number): number | null {
  if (!STRICT_DATE_RE.test(date)) return null;
  return strictDayToUtcMs(parseStrictDay(date, now));
}

export function flagVendorFromResult(result: BoomerResult | null, now: number): { score: number | null; recentBreach: boolean } {
  const score = result && !result.incomplete && typeof result.score === "number" && Number.isFinite(result.score) ? result.score : null;
  const recentBreach = result?.metrics.find((metric) => metric.key === "security")?.signals.some(({ text }) => {
    if (!/^(?:Disclosed incident\b|News:|SEC filing\b)/.test(text)) return false;
    const date = text.match(/\((\d{4}-\d{2}-\d{2})(?:T[^)]*)?\)/)?.[1];
    if (!date) return false;
    const timestamp = parseStrictUtcDay(date, now);
    return timestamp !== null && timestamp <= now && now - timestamp <= 730 * DAY_MS;
  }) ?? false;
  return { score, recentBreach };
}

export function parseExposedAccountCount(text: string): number | null {
  const match = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(billion|million|thousand|[bmk])?\s*(?:accounts?|users?|customers?|records?|individuals?|people|victims?|entries|profiles?)\b/i.exec(text);
  if (!match) return null;
  const num = Number(match[1]!.replace(/,/g, ""));
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = (match[2] ?? "").toLowerCase();
  const mult = unit === "b" || unit === "billion" ? 1_000_000_000 : unit === "m" || unit === "million" ? 1_000_000 : unit === "k" || unit === "thousand" ? 1_000 : 1;
  return Math.round(num * mult);
}

const NEGATED_EXPOSURE_RE = /\bno\s+(?:sign|evidence|indication|proof|record)\s+of\s+(?:any\s+)?(?:customer|user|client|personal|sensitive|payment|financial)\s+(?:data|records?|info(?:rmation)?)\s+(?:being\s+)?(?:breached|compromised|exposed|stolen|accessed|affected|leaked)?/gi;
const LOW_CONTAINED_RE = /\b(?:limited|minor|contained|non[- ]?customer|no\s+(?:sign\s+of\s+|evidence\s+of\s+)?customer\s+data|test\s+environment|internal[- ]?only)\b/i;

export function classifyVendorHackSeverity(incident: {
  text: string;
  sourceUrl: string;
  breachCount24m?: number | undefined;
}): { severity: HackSeverity; reason: string } {
  const text = incident.text;
  const url = incident.sourceUrl;
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = "";
  }

  if (/^SEC\s+(?:filing|Form)\s+8-K\b/i.test(text) || /\bItem\s+1\.05\b/i.test(text) || host === "sec.gov" || host.endsWith(".sec.gov")) {
    return { severity: "critical", reason: "SEC 8-K material breach" };
  }
  if (/\b(?:ransomware|extortion)\b/i.test(text)) {
    return { severity: "critical", reason: "ransomware / extortion" };
  }

  const scrubbed = text.replace(NEGATED_EXPOSURE_RE, " ");
  const criticalMatch =
    /\b(supply[- ]?chain|zero[- ]?day|mass\s+(?:breach|exfiltration|compromise)|source\s+code|customer\s+(?:data|database|records|tenants?)|enterprise\s+customers?|authentication\s+tokens?|api\s+keys?|session\s+tokens?|signing\s+keys?|social\s+security|credit\s+cards?|payment\s+cards?|ssn)\b/i.exec(scrubbed);
  if (criticalMatch) {
    const token = criticalMatch[1]!.toLowerCase().replace(/\s+/g, " ");
    return { severity: "critical", reason: `${token} exposed` };
  }

  const count = parseExposedAccountCount(text);
  if (count !== null && count >= 1_000_000) {
    return { severity: "critical", reason: "1M+ accounts exposed" };
  }
  if ((incident.breachCount24m ?? 0) >= 2) {
    return { severity: "critical", reason: "multiple breaches in 24 months" };
  }

  if (LOW_CONTAINED_RE.test(text)) {
    return { severity: "low", reason: "limited / contained incident" };
  }

  if (host === "haveibeenpwned.com" || host.endsWith(".haveibeenpwned.com") || /\bVerified data breach\b/i.test(text)) {
    return { severity: "high", reason: "HIBP verified breach" };
  }
  if (count !== null && count >= 100_000) {
    return { severity: "high", reason: "100K+ accounts exposed" };
  }
  if (/\b(?:data\s+breach|verified\s+data\s+breach|passwords?|credentials?|pii|personal\s+data|exfiltrat\w*|stolen|hacked|cyber[- ]?attack\w*|intrusion|compromis\w*)\b/i.test(scrubbed)) {
    return { severity: "high", reason: "confirmed data breach / hack" };
  }
  return { severity: "moderate", reason: "disclosed security incident" };
}

const SEVERITY_BASE_POINTS: Record<HackSeverity, readonly [number, number, number]> = {
  critical: [14, 10, 5],
  high: [9, 6, 3],
  moderate: [5, 3, 2],
  low: [2, 1, 1],
};

export function subprocessorBreachPoints(severity: HackSeverity, incidentDate: string, now: number): number {
  const ts = parseStrictUtcDay(incidentDate, now);
  if (ts === null || ts > now + DAY_MS) return 0;
  const age = Math.max(0, now - ts);
  if (age > FIVE_YEARS_DAYS * DAY_MS) return 0;
  const [recent12m, mid36m, old60m] = SEVERITY_BASE_POINTS[severity];
  if (age <= 365 * DAY_MS) return recent12m;
  if (age <= 1095 * DAY_MS) return mid36m;
  return old60m;
}

function cleanIncidentSummary(text: string): string {
  return text
    .replace(/^Disclosed incident(?:\s*\([^)]*\))?:\s*/i, "")
    .replace(/^News:\s*/i, "")
    .replace(/\s*·\s*\d+\s+sources?\s*$/i, "")
    .replace(/\s*\((?:\d{4}-\d{2}-\d{2}(?:T[^)]*)?|date unknown)\)\s*$/i, "")
    .trim();
}

export function extractVendorBreach(
  vendor: { name: string; domain: string; purpose?: string | undefined },
  result: BoomerResult | null,
  feedHacks: ReadonlyArray<{ headline: string; published_on: string; source_url: string; product?: string | null }>,
  now: number,
): SubprocessorBreachSignal | null {
  const candidatesByUrl = new Map<string, { date: string; timestamp: number; rawText: string; summary: string; sourceUrl: string }>();
  const addCandidate = (dateRaw: string, rawText: string, sourceUrl: string) => {
    const date = dateRaw.slice(0, 10);
    const ts = parseStrictUtcDay(date, now);
    if (ts === null || ts > now + DAY_MS || now - ts > FIVE_YEARS_DAYS * DAY_MS) return;
    if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(sourceUrl)) return;
    const cleanUrl = sourceUrl.trim();
    if (candidatesByUrl.has(cleanUrl)) return;
    candidatesByUrl.set(cleanUrl, {
      date,
      timestamp: ts,
      rawText,
      summary: cleanIncidentSummary(rawText) || rawText.trim(),
      sourceUrl: cleanUrl,
    });
  };

  const secMetric = result?.metrics.find((m) => m.key === "security");
  for (const sig of secMetric?.signals ?? []) {
    if (!/^(?:Disclosed incident\b|News:|SEC filing\b)/.test(sig.text)) continue;
    const date = sig.text.match(/\((\d{4}-\d{2}-\d{2})(?:T[^)]*)?\)/)?.[1];
    if (date) addCandidate(date, sig.text, sig.sourceUrl);
  }
  for (const h of feedHacks) {
    const hibpDate = /\bbreached\s+(\d{4}-\d{2}-\d{2})\b/i.exec(h.headline)?.[1];
    addCandidate(hibpDate ?? h.published_on, h.headline, h.source_url);
  }

  const candidates = [...candidatesByUrl.values()];
  if (!candidates.length) return null;

  const recent24mDates = new Set(
    candidates.filter((c) => now - c.timestamp <= 730 * DAY_MS).map((c) => c.date),
  );
  const breachCount24m = recent24mDates.size;

  const vendorScore =
    result && !result.incomplete && typeof result.score === "number" && Number.isFinite(result.score)
      ? result.score
      : null;

  let best: SubprocessorBreachSignal | null = null;
  for (const c of candidates) {
    const in24m = now - c.timestamp <= 730 * DAY_MS;
    const classified = classifyVendorHackSeverity({
      text: c.rawText,
      sourceUrl: c.sourceUrl,
      breachCount24m: in24m ? breachCount24m : 0,
    });
    const points = subprocessorBreachPoints(classified.severity, c.date, now);
    if (points <= 0) continue;
    if (
      !best ||
      points > best.points ||
      (points === best.points && c.date > best.incidentDate)
    ) {
      best = {
        vendorName: vendor.name,
        vendorDomain: vendor.domain,
        vendorScore,
        ...(vendor.purpose ? { purpose: vendor.purpose } : {}),
        severity: classified.severity,
        severityReason: classified.reason,
        incidentDate: c.date,
        incidentSummary: c.summary,
        sourceUrl: c.sourceUrl,
        breachCount24m,
        points,
      };
    }
  }
  return best;
}

export function matchSubprocessorDependents(
  lists: ReadonlyArray<{ domain: string; vendors: unknown }>,
  hackedDomains: ReadonlySet<string>,
  lookupNames: ReadonlyArray<{ domain: string; name: string | null }>,
): Map<string, string[]> {
  const dependents = new Map<string, string[]>();
  if (hackedDomains.size === 0 || lists.length === 0) return dependents;

  const byName = new Map<string, Set<string>>();
  for (const row of lookupNames) {
    if (!row.name) continue;
    const key = normalizeVendor(row.name);
    if (!key) continue;
    const set = byName.get(key) ?? new Set<string>();
    set.add(row.domain);
    byName.set(key, set);
  }

  for (const list of lists) {
    const customerDomain = list.domain.trim().toLowerCase();
    if (!customerDomain || !Array.isArray(list.vendors)) continue;
    const matched = new Set<string>();
    for (const entry of list.vendors) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const name = typeof obj["name"] === "string" ? obj["name"] : "";
      if (!isNamedCompany(name)) continue;
      const keySource = typeof obj["key"] === "string" && obj["key"] ? obj["key"] : name;
      if (!keySource) continue;
      const key = normalizeVendor(keySource);
      if (!key) continue;
      const exact = byName.get(key);
      const resolved = VENDOR_DOMAINS[key] ?? (exact?.size === 1 ? ([...exact][0] ?? null) : null);
      if (resolved && resolved !== customerDomain && hackedDomains.has(resolved)) {
        matched.add(resolved);
      }
    }
    if (matched.size > 0) {
      dependents.set(customerDomain, [...matched].sort());
    }
  }
  return dependents;
}