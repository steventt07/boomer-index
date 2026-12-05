// Pure helpers deciding whether an incident headline is about a company, and whether it is a
// security event or an availability (outage) event. Shared by scoring and the news feed.

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Word right before the name that means the company is only mentioned, not the victim.
const LINK_BEFORE = new Set(["via", "through", "affecting", "affects", "affected", "impacts", "impacting", "including", "as", "at", "to", "in", "of", "on", "from", "with", "after", "by", "claim", "claims"]);
// Word right after the name that points at a third party (supplier, users, an account on it…).
const LINK_AFTER = new Set(["supplier", "suppliers", "vendor", "vendors", "partner", "partners", "customer", "customers", "user", "users", "employee", "employees", "account", "accounts", "instance", "instances", "affected", "contractor", "subsidiary"]);
// Breach nouns that make "X breach" / "X data breach" a subject phrase.
const BREACH_NOUNS = new Set(["breach", "breached", "breaches", "hack", "hacked", "data", "leak", "leaked", "ransomware", "cyberattack", "cyber", "incident", "compromise", "compromised", "security"]);
// Capitalized words after the name that are verbs/connectors, not part of a different entity.
const CONNECTORS = new Set(["says", "say", "confirms", "confirm", "discloses", "hit", "hits", "suffers", "faces", "investigates", "warns", "admits", "reveals", "reports", "notifies", "begins", "urges", "tells", "disables", "pauses", "falls", "and", "or", "is", "was", "has", "data", "breach", "breached", "hacked"]);
const BREACH_WORD = /\b(breach\w*|hack\w*|leak\w*|ransomware|compromis\w*|stolen|exposed|cyberattack\w*|vulnerabilit\w*)\b/i;

export function isIncidentSubject(title: string, companyName: string): boolean {
  const name = companyName.trim();
  if (!name || !title) return false;
  const m = new RegExp(`(^|[^A-Za-z0-9&])(${esc(name)})(?=$|[^A-Za-z0-9&])`, "i").exec(title);
  if (!m) return false;
  const start = m.index + m[1]!.length;
  const end = start + m[2]!.length;
  const before = title.slice(0, start).trim().split(/\s+/).filter(Boolean);
  const prev = (before.at(-1) ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (prev && LINK_BEFORE.has(prev)) return false;

  const rest = title.slice(end);
  const possessive = /^['’]s\b/i.test(rest);
  const nextRaw = possessive ? "" : (/^\s+([A-Za-z][\w-]*)/.exec(rest)?.[1] ?? "");
  const next = nextRaw.toLowerCase();
  if (next && LINK_AFTER.has(next)) return false;
  // "Siemens Energy" is a different company than Siemens.
  if (nextRaw && /^[A-Z]/.test(nextRaw) && !CONNECTORS.has(next) && !BREACH_NOUNS.has(next)) return false;

  const early = before.length < 3;
  const breachPhrase = possessive || BREACH_NOUNS.has(next);
  if (!early && !breachPhrase) return false;

  // "Meta pauses work with Mercor after data breach": the breach belongs to the other company.
  const b = BREACH_WORD.exec(rest);
  const between = b ? rest.slice(0, b.index) : rest;
  if (/\b(?:[Ww]ith|[Aa]fter)\s+[A-Z]/.test(between)) return false;
  return true;
}

const SECURITY_EVENT = /\b(breach\w*|hack(?:ed|er|ers|ing|s)?|ransomware|unauthori[sz]ed access|compromis\w*|stolen|exfiltrat\w*|zero[- ]day|malware|cyber[- ]?attack\w*)\b/i;
const AVAILABILITY = /\b(outages?|downtime|availability report|degraded performance|delays?|delayed|latency|service disruptions?|disruptions?|went down|down|crash(?:es|ed)?|power outage|grid outage)\b/i;

export type IncidentKind = "security" | "availability";

export function classifyIncident(text: string): IncidentKind {
  // Questions ("was it a breach?", "is your data safe?") are not confirmed security events.
  const statements = (text ?? "").split(/(?<=[?.!—:])/).filter((p) => !p.trim().endsWith("?")).join(" ");
  if (SECURITY_EVENT.test(statements)) return "security";
  return AVAILABILITY.test(text ?? "") ? "availability" : "security";
}
