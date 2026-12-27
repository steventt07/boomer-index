// Private v9 vs v10 trial. Pinned to a4423cd, separate from public scoring.
// Pure helpers deciding whether an incident headline is about a company, and whether it is a
// security event or an availability (outage) event. Shared by scoring and the news feed.

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Word right before the name that means the company is only mentioned, not the victim.
const LINK_BEFORE = new Set([
  "via",
  "through",
  "affecting",
  "affects",
  "affected",
  "impacts",
  "impacting",
  "including",
  "as",
  "at",
  "to",
  "in",
  "of",
  "on",
  "from",
  "with",
  "after",
  "by",
  "claim",
  "claims",
]);
// Word right after the name that points at a third party (supplier, users, an account on it…).
const LINK_AFTER = new Set([
  "supplier",
  "suppliers",
  "vendor",
  "vendors",
  "partner",
  "partners",
  "customer",
  "customers",
  "user",
  "users",
  "employee",
  "employees",
  "account",
  "accounts",
  "instance",
  "instances",
  "affected",
  "contractor",
  "subsidiary",
  "team",
  "researchers",
  "chief",
  "executive",
  "feature",
  "update",
  "patch",
]);
// Breach nouns that make "X breach" / "X data breach" a subject phrase.
const BREACH_NOUNS = new Set([
  "breach",
  "breached",
  "breaches",
  "hack",
  "hacked",
  "data",
  "leak",
  "leaked",
  "ransomware",
  "cyberattack",
  "compromise",
  "compromised",
]);
const CONTEXT_NOUNS = new Set(["cyber", "security", "incident", "systems"]);
const BREACH_VERBS = new Set([
  "breach",
  "breached",
  "breaches",
  "hacks",
  "hacked",
  "hits",
  "targets",
  "compromises",
  "infiltrates",
]);
const GENERIC_OPENERS = new Set([
  "hackers",
  "hacker",
  "attackers",
  "data",
  "breach",
  "cyberattack",
  "ransomware",
  "exclusive",
  "breaking",
  "report",
  "alert",
  "major",
  "massive",
]);
const ACTION_ON_OTHER =
  /\b(?:probes|investigates|examines|reviews|audits|pauses|suspends|halts|drops|ends|blocks|sues|blames|responds\s+to|reacts\s+to)\b/gi;
// Capitalized words after the name that are verbs/connectors, not part of a different entity.
const CONNECTORS = new Set([
  "says",
  "say",
  "confirms",
  "confirm",
  "discloses",
  "hit",
  "hits",
  "suffers",
  "faces",
  "investigates",
  "warns",
  "admits",
  "reveals",
  "reports",
  "notifies",
  "begins",
  "urges",
  "tells",
  "disables",
  "pauses",
  "falls",
  "and",
  "or",
  "is",
  "was",
  "has",
  "data",
  "breach",
  "breached",
  "hacked",
]);
const BREACH_WORD =
  /\b(breach\w*|hack\w*|leak\w*|ransomware|compromis\w*|stolen|exposed|cyberattack\w*|vulnerabilit\w*)\b/i;

export function isIncidentSubject(title: string, companyName: string): boolean {
  const name = companyName.trim();
  if (!name || !title) return false;
  const m = new RegExp(`(^|[^A-Za-z0-9&])(${esc(name)})(?=$|[^A-Za-z0-9&])`, "i").exec(title);
  if (!m) return false;
  const start = m.index + (m[1]?.length ?? 0);
  const end = start + name.length;
  const before = title.slice(0, start).trim().split(/\s+/).filter(Boolean);
  const prev = (before.at(-1) ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (prev && LINK_BEFORE.has(prev)) return false;

  const rest = title.slice(end);
  const possessive = /^['’]s\b/i.test(rest);
  const nextRaw = possessive ? "" : (/^\s+([A-Za-z][\w-]*)/.exec(rest)?.[1] ?? "");
  const next = nextRaw.toLowerCase();
  if (next && LINK_AFTER.has(next)) return false;
  const contextualBreach =
    CONTEXT_NOUNS.has(next) && /^\s+[A-Za-z]+\s+(?:breach|attack|incident)\b/i.test(rest);
  // "Siemens Energy" is a different company than Siemens.
  if (
    nextRaw &&
    /^[A-Z]/.test(nextRaw) &&
    !CONNECTORS.has(next) &&
    !BREACH_NOUNS.has(next) &&
    !contextualBreach
  )
    return false;

  const early = before.length < 3;
  // Later mentions need an explicit victim verb and a generic opener, not another entity.
  const first = (before[0] ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!early && !(BREACH_VERBS.has(prev) && GENERIC_OPENERS.has(first))) return false;

  // "Meta pauses work with Mercor after data breach": the breach belongs to the other company.
  const b = BREACH_WORD.exec(rest);
  const between = b ? rest.slice(0, b.index) : rest;
  if (early) {
    // "Apple cyber team probes Tata ...": Apple investigates, but Tata is the victim.
    for (const action of between.matchAll(ACTION_ON_OTHER)) {
      const precedingWords = between.slice(0, action.index).trim().split(/\s+/).filter(Boolean);
      if (
        precedingWords.length < 4 &&
        /\b[A-Z][A-Za-z0-9&-]*\b/.test(between.slice(action.index + action[0].length))
      )
        return false;
    }
  }
  if (/\b(?:[Ww]ith|[Aa]fter)\s+[A-Z]/.test(between)) return false;
  return true;
}

const SECURITY_EVENT =
  /\b(breach\w*|hack(?:ed|er|ers|ing|s)?|ransomware|unauthori[sz]ed access|compromis\w*|stolen|exfiltrat\w*|zero[- ]day|malware|cyber[- ]?attack\w*)\b/i;
const AVAILABILITY =
  /\b(outages?|downtime|availability report|degraded performance|delays?|delayed|latency|service disruptions?|disruptions?|went down|down|crash(?:es|ed)?|power outage|grid outage)\b/i;

export type IncidentKind = "security" | "availability";

export function classifyIncident(text: string): IncidentKind {
  // Questions ("was it a breach?", "is your data safe?") are not confirmed security events.
  const statements = (text ?? "")
    .split(/(?<=[?.!—:])/)
    .filter((p) => !p.trim().endsWith("?"))
    .join(" ");
  if (SECURITY_EVENT.test(statements)) return "security";
  return AVAILABILITY.test(text ?? "") ? "availability" : "security";
}

export type IncidentItem = {
  kind: "breach" | "news";
  date: string | null;
  title: string;
  url: string;
};

const INCIDENT_STOPWORDS = new Set(
  "says said data breach breached breaches hack hacked hackers hacker hacking security incident cyber cyberattack attack attackers leak leaked stolen stole exposed compromise compromised ransomware report reports confirms the and for from with after over into its their has have was were new million thousands users customers".split(
    " ",
  ),
);
const contentWords = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2);

type IncidentRange = readonly [number, number];
const DAY_MS = 86_400_000;

// Preserve partial-date uncertainty; an explicit date span uses its first date.
function incidentRange(value: string | null): IncidentRange | null {
  if (!value) return null;
  const date = value.trim().split(/\s+to\s+/i)[0] ?? "";
  if (/^\d{4}$/.test(date)) {
    const start = Date.parse(`${date}-01-01T00:00:00Z`) / DAY_MS;
    const end = Date.parse(`${date}-12-31T00:00:00Z`) / DAY_MS;
    return [start, end];
  }
  const month = /^(\d{4})-(\d{2})(?:-\?\?)?$/.exec(date);
  if (month) {
    const year = month[1];
    const number = Number(month[2]);
    if (!year || number < 1 || number > 12) return null;
    const start = Date.parse(`${year}-${month[2]}-01T00:00:00Z`) / DAY_MS;
    const nextYear = number === 12 ? Number(year) + 1 : Number(year);
    const nextMonth = number === 12 ? 1 : number + 1;
    const end =
      Date.parse(
        `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-01T00:00:00Z`,
      ) /
        DAY_MS -
      1;
    return [start, end];
  }
  const hasDay =
    /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}(?=T|\b)|\b\d{1,2}[-/]\d{1,2}[-/]\d{4}\b|\b[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}\s+[A-Za-z]{3,9}\b/.test(
      date,
    );
  if (!hasDay) return null;
  const time = Date.parse(date);
  const day = Math.floor(time / DAY_MS);
  return Number.isFinite(day) ? [day, day] : null;
}

/** Date-aware, transitive grouping; source items are never mutated or discarded. */
export function groupIncidents(items: IncidentItem[], companyName: string): IncidentItem[][] {
  const excluded = new Set([...INCIDENT_STOPWORDS, ...contentWords(companyName)]);
  const words = items.map(
    (item) => new Set(contentWords(item.title).filter((word) => !excluded.has(word))),
  );
  const ranges = items.map((item) => incidentRange(item.date));
  const parents = items.map((_, index) => index);
  const root = (index: number): number => {
    const parent = parents[index];
    if (parent === undefined || parent === index) return index;
    const found = root(parent);
    parents[index] = found;
    return found;
  };
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const left = words[i];
      const right = words[j];
      if (!left || !right) continue;
      const shared = [...left].filter((word) => right.has(word)).length;
      const union = left.size + right.size - shared;
      const similarity = union ? shared / union : 0;
      const leftRange = ranges[i];
      const rightRange = ranges[j];
      let same: boolean;
      if (leftRange && rightRange) {
        const gap = Math.max(0, leftRange[0] - rightRange[1], rightRange[0] - leftRange[1]);
        const exactDays = leftRange[0] === leftRange[1] && rightRange[0] === rightRange[1];
        same = (exactDays && gap <= 3) || (gap <= 30 && (shared >= 2 || similarity >= 0.25));
      } else {
        same = (shared >= 2 && similarity >= 0.25) || similarity >= 0.5;
      }
      if (same) parents[root(j)] = root(i);
    }
  }
  const groups = new Map<number, IncidentItem[]>();
  items.forEach((item, index) => {
    const id = root(index);
    const group = groups.get(id) ?? [];
    group.push(item);
    groups.set(id, group);
  });
  return [...groups.values()].map((group) => {
    let earliest = 0;
    let earliestDay = Infinity;
    group.forEach((item, index) => {
      const range = incidentRange(item.date);
      if (range && range[0] < earliestDay) {
        earliest = index;
        earliestDay = range[0];
      }
    });
    return [
      ...group.slice(earliest, earliest + 1),
      ...group.slice(0, earliest),
      ...group.slice(earliest + 1),
    ];
  });
}
