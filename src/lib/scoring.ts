// Deterministic Boomer Index scoring. Pure: no network, no I/O.
import { classifyIncident, groupIncidents, isIncidentSubject, type IncidentItem } from "./incidents";
import { csafSummaryText, type CsafSummary } from "./csaf";
export type Signal = { text: string; sourceUrl: string; evidenceUrl?: string; evidenceLabel?: string; moreSources?: string[] };
export type MetricKey = "security" | "agentic" | "deployment" | "vulnerabilities" | "reliability";
export type Metric = {
  key: MetricKey;
  name: string;
  baseWeight: number;
  usedWeight: number;
  score: number | null;
  noData: boolean;
  explanation: string;
  signals: Signal[];
};
export type BoomerResult = {
  company: { name: string; domain: string; logo: string | null };
  industry: string | null;
  score: number | null;
  incomplete: boolean;
  metrics: Metric[];
  missingMetrics: string[];
  researchedAt: string;
  cached: boolean;
};

type Nullable<T> = T | null | undefined;
export type Research = {
  breaches?: Nullable<Array<{ date?: Nullable<string>; summary?: Nullable<string>; source?: Nullable<string> }>>;
  security_program?: Nullable<{
    bug_bounty_or_vdp?: Nullable<boolean>;
    trust_page_url?: Nullable<string>;
    certifications?: Nullable<Array<Nullable<string>>>;
    sources?: Nullable<Array<Nullable<string>>>;
  }>;
  vulnerabilities?: Nullable<
    Array<{ id?: Nullable<string>; summary?: Nullable<string>; patched?: Nullable<boolean>; days_to_fix?: Nullable<number>; source?: Nullable<string> }>
  >;
  reliability?: Nullable<{
    status_page_url?: Nullable<string>;
    notable_outages?: Nullable<Array<{ date?: Nullable<string>; summary?: Nullable<string>; source?: Nullable<string> }>>;
  }>;
  deployment?: Nullable<{ changelog_url?: Nullable<string>; release_cadence?: Nullable<string>; source?: Nullable<string> }>;
  agentic?: Nullable<{
    public_api?: Nullable<boolean>;
    openapi_docs?: Nullable<boolean>;
    mcp_server?: Nullable<boolean>;
    notes?: Nullable<string>;
    sources?: Nullable<Array<Nullable<string>>>;
  }>;
};
export type NvdCve = { id: string; published: string; patchListed: boolean; sourceUrl: string };
export type NvdRecords = { total: number; cves: NvdCve[]; windowDays: number };
export type KevCve = { id: string; dateAdded: string };
export type KevRecords = { vendor: string; total: number; recent: number; cves: KevCve[]; windowDays: number };
export type CveFixSource = "timeline" | "github-commit" | "github-pr" | "github-release" | "advisory-date" | "csaf-advisory";
export type CveOfficialRecord = {
  id: string;
  published: string;
  sourceUrl: string;
  kev: boolean;
  fixDate: string | null;
  daysToFix: number | null;
  fixSource: CveFixSource | null;
  fixSourceUrl: string | null;
};
export type SecIncidentFiling = { form: string; filedAt: string; sourceUrl: string };
// Official records: null/undefined = not checked or unavailable (never treated as evidence).
export type ChangelogPage = { url: string; markdown: string };
export type GithubReleaseRepo = { name: string; url: string; releaseCount: number; latest: string };
export type GithubReleaseRecords = { org: string; orgUrl: string; repos: GithubReleaseRepo[]; dates: string[]; windowDays: number };
export type OfficialRecords = {
  nvd?: NvdRecords | null;
  sec?: SecIncidentFiling[] | null;
  changelog?: ChangelogPage | null;
  github?: GithubReleaseRecords | null;
  kev?: KevRecords | null;
  cves?: CveOfficialRecord[] | null;
  csaf?: CsafSummary | null;
};
export type NewsArticle = { title: string; url: string; published_at?: Nullable<string>; source?: Nullable<{ domain?: Nullable<string> }> };

export const WEIGHTS: Record<MetricKey, number> = {
  security: 60,
  agentic: 10,
  deployment: 10,
  vulnerabilities: 10,
  reliability: 10,
};
const NAMES: Record<MetricKey, string> = {
  security: "Security posture",
  agentic: "Agentic readiness",
  deployment: "Time to deployment",
  vulnerabilities: "Vulnerabilities fixed",
  reliability: "Reliability",
};
const BREACH_WORDS = ["breach", "hack", "hacked", "leak", "ransomware", "compromise", "stolen", "exposed", "cyberattack"];
const DAY = 86_400_000;

export const isUrl = (s: unknown): s is string => typeof s === "string" && /^https?:\/\/[^\s]+\.[^\s]+/i.test(s.trim());
const clamp = (n: number) => Math.max(0, Math.min(100, n));
const str = (s: unknown) => (typeof s === "string" && s.trim() ? s.trim() : null);
const firstUrl = (arr: Nullable<Array<Nullable<string>>>) => (arr ?? []).find(isUrl) ?? null;
const parseDate = (s: Nullable<string>) => {
  if (!s) return null;
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return t;
  const y = /\b(19|20)\d{2}\b/.exec(s);
  return y ? Date.UTC(Number(y[0]), 0, 1) : null;
};

export function filterNews(articles: NewsArticle[], companyName: string): NewsArticle[] {
  const seen = new Set<string>();
  return articles.filter((a) => {
    if (!a || !isUrl(a.url) || typeof a.title !== "string") return false;
    const t = a.title.toLowerCase();
    if (!BREACH_WORDS.some((w) => t.includes(w)) || !isIncidentSubject(a.title, companyName)) return false;
    if (seen.has(a.url)) return false;
    seen.add(a.url);
    return true;
  });
}

const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2));
export function groupStories(articles: NewsArticle[]): NewsArticle[][] {
  const groups: { w: Set<string>; items: NewsArticle[] }[] = [];
  for (const a of articles) {
    const w = words(a.title);
    const g = groups.find((g) => {
      const inter = [...w].filter((x) => g.w.has(x)).length;
      const union = new Set([...w, ...g.w]).size || 1;
      return inter / union >= 0.5;
    });
    if (g) g.items.push(a);
    else groups.push({ w, items: [a] });
  }
  return groups.map((g) => g.items);
}

function metric(key: MetricKey, score: number | null, explanation: string, signals: Signal[]): Metric {
  return { key, name: NAMES[key], baseWeight: WEIGHTS[key], usedWeight: 0, score: score === null ? null : Math.round(clamp(score)), noData: score === null, explanation, signals };
}

export function scoreSecurity(r: Research, news: NewsArticle[], now: number, sec: SecIncidentFiling[] = [], companyName = ""): Metric {
  const split = splitIncidents(r, news);
  r = split.research;
  news = split.news;
  const breaches = (r.breaches ?? []).filter((b) => b && isUrl(b.source));
  const items: IncidentItem[] = [];
  for (const b of breaches) {
    if (isUrl(b.source)) items.push({ kind: "breach", date: b.date ?? null, title: str(b.summary) ?? "security incident", url: b.source });
  }
  for (const a of news) items.push({ kind: "news", date: a.published_at ?? null, title: a.title, url: a.url });
  const incidents = groupIncidents(items, companyName);
  const sp = r.security_program ?? {};
  const spSource = firstUrl(sp.sources);
  const trust = isUrl(sp.trust_page_url) ? sp.trust_page_url : null;
  const bounty = typeof sp.bug_bounty_or_vdp === "boolean" && spSource ? sp.bug_bounty_or_vdp : null;
  const certs = spSource ? (sp.certifications ?? []).map(str).filter((c): c is string => !!c) : [];
  const hasProgram = trust !== null || bounty !== null || certs.length > 0;
  const signals: Signal[] = [];
  for (const group of incidents) {
    const first = group[0];
    if (!first) continue;
    const text = first.kind === "breach"
      ? `Disclosed incident${first.date ? ` (${first.date})` : ""}: ${first.title}`
      : `News: ${first.title}${first.date ? ` (${first.date.slice(0, 10)})` : ""}`;
    const moreSources = [...new Set(group.map((item) => item.url))].filter((url) => url !== first.url);
    signals.push({ text: `${text}${group.length > 1 ? ` · ${group.length} sources` : ""}`, sourceUrl: first.url, ...(moreSources.length ? { moreSources } : {}) });
  }
  for (const f of sec) {
    signals.push({ text: `SEC filing ${f.form} (${f.filedAt}): Item 1.05 material cybersecurity incident${f.form === "8-K/A" ? " · amendment" : ""}`, sourceUrl: f.sourceUrl });
  }
  if (bounty !== null) signals.push({ text: bounty ? "Has a bug bounty or vulnerability disclosure program" : "No public bug bounty or disclosure program found", sourceUrl: spSource! });
  if (trust) signals.push({ text: "Public trust / security page", sourceUrl: trust });
  if (certs.length) signals.push({ text: `Certifications: ${certs.join(", ")}`, sourceUrl: spSource! });

  // SEC: each original 8-K with Item 1.05 is one disclosed incident; amendments add no count.
  const secIncidents = sec.filter((f) => f.form === "8-K");
  if (!breaches.length && !incidents.length && !hasProgram && !sec.length) return metric("security", null, "No sourced public security signals found.", []);

  const breachGroups = incidents.filter((group) => group.some((item) => item.kind === "breach")).length;
  const newsGroups = incidents.filter((group) => group.some((item) => item.kind === "news")).length;
  const count = Math.max(breachGroups, newsGroups, secIncidents.length);
  let s = 40 + Math.min(45, 15 * count);
  const recent = [...breaches.map((b) => parseDate(b.date)), ...news.map((a) => parseDate(a.published_at)), ...secIncidents.map((f) => parseDate(f.filedAt))].some((t) => t !== null && now - t <= 730 * DAY);
  if (recent) s += 5;
  if (bounty === true) s -= 10;
  if (trust) s -= 10;
  if (certs.some((c) => /soc\s*-?\s*2|iso\s*\/?\s*(iec\s*)?27001/i.test(c))) s -= 10;
  const exp = `${count} disclosed incident${count === 1 ? "" : "s"} in 5 years${recent ? ", one within 24 months" : ""}${secIncidents.length ? ` (${secIncidents.length} reported to the SEC)` : ""}. Programs like bug bounties, trust pages and SOC 2 / ISO 27001 lower the score.`;
  return metric("security", s, exp, signals);
}

export function scoreVulnerabilities(
  r: Research,
  now: number,
  nvd: NvdRecords | null = null,
  officialCves: CveOfficialRecord[] = [],
  kev: KevRecords | null = null,
  csaf: CsafSummary | null = null,
): Metric {
  const minYear = new Date(now).getUTCFullYear() - 3;
  const vulns = (r.vulnerabilities ?? []).filter((v) => {
    if (!v || !isUrl(v.source)) return false;
    const m = /CVE-(\d{4})-/i.exec(v.id ?? "");
    const y = m ? Number(m[1]) : null;
    return y !== null && y >= minYear;
  });
  type Known = { patched: boolean; days_to_fix?: number | null | undefined };
  const known: Known[] = vulns.filter((v) => typeof v.patched === "boolean") as Known[];
  const signals: Signal[] = vulns.map((v) => ({
    text: `${v.id}: ${v.patched === true ? "patched" : v.patched === false ? "not patched" : "patch status unknown"}${typeof v.days_to_fix === "number" ? ` · ${v.days_to_fix} days to fix` : ""}`,
    sourceUrl: v.source!,
  }));

  if (kev) {
    signals.push({
      text: `CISA KEV lists ${kev.total} ${kev.vendor} CVEs added in the last 3 years (${kev.recent} in the last 12 months)`,
      sourceUrl: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
    });
  }
  if (nvd) {
    signals.push({
      text: `NVD sample: ${nvd.cves.length} vendor-issued CVEs from the last ${nvd.windowDays} days (API date-range cap; ${nvd.total} total)`,
      sourceUrl: "https://nvd.nist.gov/vuln/search",
    });
  }
  if (csaf && officialCves.some((cve) => cve.fixSource === "csaf-advisory")) {
    signals.push({
      text: csafSummaryText(csaf, officialCves),
      sourceUrl: csaf.providerUrl,
      ...(csaf.advisoryUrls.length ? { moreSources: csaf.advisoryUrls } : {}),
    });
  }

  const webIds = new Set(vulns.filter((v) => typeof v.patched === "boolean").map((v) => (v.id ?? "").toUpperCase()));
  const dated = officialCves.filter((cve) => cve.fixDate && cve.fixSource && cve.fixSourceUrl && typeof cve.daysToFix === "number");
  const officialForScore = dated.filter((cve) => !webIds.has(cve.id));
  // Official-only scoring needs three dated fixes; a Patch tag without a date never counts.
  if (officialForScore.length >= 3) {
    for (const cve of officialForScore) known.push({ patched: true, days_to_fix: cve.daysToFix });
  }

  const sourceLabels: Record<Exclude<CveFixSource, never>, string> = {
    timeline: "CVE.org timeline",
    "github-commit": "GitHub commit",
    "github-pr": "GitHub pull request",
    "github-release": "GitHub release",
    "advisory-date": "advisory date",
    "csaf-advisory": "vendor CSAF advisory",
  };
  for (const cve of dated.slice(0, 5)) {
    const label = sourceLabels[cve.fixSource!];
    signals.push({
      text: `${cve.id}: fixed in ${cve.daysToFix} days (fix date from ${label})`,
      sourceUrl: cve.sourceUrl,
      evidenceUrl: cve.fixSourceUrl!,
      evidenceLabel: label,
    });
  }
  for (const cve of officialCves.filter((record) => !record.fixDate).slice(0, 12)) {
    signals.push({ text: `${cve.id}: no dated fix record found`, sourceUrl: `https://cveawg.mitre.org/api/cve/${cve.id}` });
  }

  const officialDays = officialForScore.map((cve) => cve.daysToFix!).sort((a, b) => a - b);
  const within30 = officialDays.filter((days) => days <= 30).length;
  const middle = Math.floor(officialDays.length / 2);
  const median = officialDays.length
    ? officialDays.length % 2
      ? officialDays[middle]!
      : (officialDays[middle - 1]! + officialDays[middle]!) / 2
    : null;
  const officialNote = officialCves.length
    ? ` Official dated fixes: fixed within 30 days: ${within30} of ${officialDays.length}${median !== null ? `; median ${median} days` : ""}.`
    : "";

  if (!known.length) {
    return metric(
      "vulnerabilities",
      null,
      `No dated fix record found with enough evidence to score. Official-only scoring needs at least 3 dated fixes; found ${officialForScore.length}.${officialNote}`,
      signals,
    );
  }
  const unpatched = known.filter((v) => v.patched === false).length;
  let s = (100 * unpatched) / known.length;
  const days = known.map((v) => v.days_to_fix).filter((d): d is number => typeof d === "number" && d >= 0);
  const avg = days.length ? days.reduce((a, b) => a + b, 0) / days.length : null;
  if (avg !== null && avg > 90) s += 20;
  return metric(
    "vulnerabilities",
    s,
    `${unpatched} of ${known.length} recent CVEs unpatched${avg !== null ? `, avg ${Math.round(avg)} days to fix` : ""}.${officialNote}`,
    signals,
  );
}

// Availability items (outages, delays, availability reports) leave Security and become
// Reliability outage signals; an outage already listed (same source URL) is not duplicated.
export function splitIncidents(r: Research, news: NewsArticle[]): { research: Research; news: NewsArticle[] } {
  const isAvail = (t: Nullable<string>) => !!t && classifyIncident(t) === "availability";
  const moved = (r.breaches ?? []).filter((b) => b && isUrl(b.source) && isAvail(b.summary));
  const movedNews = news.filter((a) => a && isUrl(a.url) && isAvail(a.title));
  if (!moved.length && !movedNews.length) return { research: r, news };
  const existing = (r.reliability?.notable_outages ?? []).filter(Boolean);
  const seen = new Set(existing.map((o) => o!.source));
  const extra: Array<{ date?: Nullable<string>; summary?: Nullable<string>; source?: Nullable<string> }> = [];
  for (const o of [...moved.map((b) => ({ date: b!.date, summary: b!.summary, source: b!.source })), ...movedNews.map((a) => ({ date: a.published_at, summary: a.title, source: a.url }))]) {
    if (seen.has(o.source)) continue;
    seen.add(o.source);
    extra.push(o);
  }
  return {
    research: {
      ...r,
      breaches: (r.breaches ?? []).filter((b) => !moved.includes(b)),
      reliability: { ...(r.reliability ?? {}), notable_outages: [...existing, ...extra] },
    },
    news: news.filter((a) => !movedNews.includes(a)),
  };
}

export function scoreReliability(r: Research, now: number): Metric {
  const rel = r.reliability ?? {};
  const status = isUrl(rel.status_page_url) ? rel.status_page_url : null;
  const outages = (rel.notable_outages ?? []).filter((o) => {
    if (!o || !isUrl(o.source)) return false;
    const t = parseDate(o.date);
    return t !== null && now - t <= 730 * DAY;
  });
  const signals: Signal[] = [];
  if (status) signals.push({ text: "Public status page", sourceUrl: status });
  for (const o of outages) signals.push({ text: `Outage${o.date ? ` (${o.date})` : ""}: ${str(o.summary) ?? "notable outage"}`, sourceUrl: o.source! });
  if (!status && !outages.length) return metric("reliability", null, "No status page or sourced outages found.", []);
  const s = 30 + Math.min(60, 15 * outages.length) - (status ? 15 : 0);
  return metric("reliability", s, `${outages.length} notable outage${outages.length === 1 ? "" : "s"} in 2 years${status ? "; publishes a status page" : ""}.`, signals);
}

export function cadenceScore(c: string): number | null {
  const t = c.toLowerCase();
  if (/daily|continuous|multiple (times )?(per|a) week|several times (per|a) week|many times a week/.test(t)) return 10;
  if (/bi-?weekly|every (two|2) weeks|fortnight/.test(t)) return 30;
  if (/weekly/.test(t)) return 20;
  if (/monthly/.test(t)) return 40;
  if (/quarter/.test(t)) return 65;
  if (/annual|yearly|rare|infrequent/.test(t)) return 85;
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const CHANGELOG_WINDOW_DAYS = 180;
export const CHANGELOG_MIN_DATES = 3;

// Pulls distinct release dates (UTC days) out of a changelog page's text.
export function changelogDates(text: string, now: number): number[] {
  const found = new Set<number>();
  const add = (y: number, m: number, d: number) => {
    if (m < 0 || m > 11 || d < 1 || d > 31 || y < 2000) return;
    const t = Date.UTC(y, m, d);
    if (new Date(t).getUTCDate() !== d) return;
    if (t > now + DAY || now - t > CHANGELOG_WINDOW_DAYS * DAY) return;
    found.add(t);
  };
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) add(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const mon = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
  for (const m of text.matchAll(new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, "gi")))
    add(Number(m[3]), MONTHS.indexOf(m[1]!.toLowerCase()), Number(m[2]));
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${mon},?\\s+(20\\d{2})\\b`, "gi")))
    add(Number(m[3]), MONTHS.indexOf(m[2]!.toLowerCase()), Number(m[1]));
  return [...found].sort((a, b) => a - b);
}

// Median days between consecutive dated entries → same buckets as the cadence text rule.
export function measuredCadence(dates: number[]): { score: number; label: string; medianGap: number } | null {
  if (dates.length < CHANGELOG_MIN_DATES) return null;
  const gaps = dates.slice(1).map((t, i) => (t - dates[i]!) / DAY).sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const medianGap = gaps.length % 2 ? gaps[mid]! : (gaps[mid - 1]! + gaps[mid]!) / 2;
  if (medianGap <= 3) return { score: 10, label: "multiple times a week", medianGap };
  if (medianGap <= 10) return { score: 20, label: "about weekly", medianGap };
  if (medianGap <= 21) return { score: 30, label: "about every two weeks", medianGap };
  if (medianGap <= 45) return { score: 40, label: "about monthly", medianGap };
  if (medianGap <= 120) return { score: 65, label: "about quarterly", medianGap };
  return { score: 85, label: "rarely", medianGap };
}

export function scoreDeployment(r: Research, page: ChangelogPage | null = null, now = Date.now(), github: GithubReleaseRecords | null = null): Metric {
  const d = r.deployment ?? {};
  const changelog = isUrl(d.changelog_url) ? d.changelog_url : null;
  const src = isUrl(d.source) ? d.source : changelog;
  const cadence = str(d.release_cadence);
  const signals: Signal[] = [];
  if (changelog) signals.push({ text: "Public changelog / release notes", sourceUrl: changelog });

  const changelogDatesFound = page && isUrl(page.url) ? changelogDates(page.markdown, now) : [];
  const changelogMeasured = measuredCadence(changelogDatesFound);
  if (page && isUrl(page.url) && changelogMeasured) {
    signals.push({
      text: `Changelog: ${changelogDatesFound.length} dated releases in the last ${CHANGELOG_WINDOW_DAYS} days, median ${Math.round(changelogMeasured.medianGap)} days apart (latest ${new Date(changelogDatesFound[changelogDatesFound.length - 1]!).toISOString().slice(0, 10)})`,
      sourceUrl: page.url,
    });
  }

  const githubDates = (github?.dates ?? [])
    .map((date) => Date.parse(date))
    .filter((date) => Number.isFinite(date) && date <= now && now - date <= CHANGELOG_WINDOW_DAYS * DAY);
  if (github && githubDates.length) {
    const latest = new Date(Math.max(...githubDates)).toISOString().slice(0, 10);
    const atLeast = github.repos.some((repo) => repo.releaseCount === 10) ? "at least " : "";
    signals.push({
      text: `GitHub org ${github.org}: ${atLeast}${githubDates.length} releases across ${github.repos.length} repos in the last ${github.windowDays} days (latest ${latest})`,
      sourceUrl: github.orgUrl,
    });
    for (const repo of github.repos.slice(0, 3)) {
      const count = repo.releaseCount === 10 ? "10+" : String(repo.releaseCount);
      signals.push({ text: `${repo.name}: ${count} releases, latest ${repo.latest.slice(0, 10)}`, sourceUrl: repo.url });
    }
  }

  // Keep every distinct GitHub release, even when two ship on one calendar day.
  const allDates = [...changelogDatesFound, ...githubDates].sort((a, b) => a - b);
  const measured = measuredCadence(allDates);
  if (measured) {
    const sources = changelogDatesFound.length && githubDates.length ? "the public changelog and GitHub releases" : githubDates.length ? "public GitHub releases" : "the public changelog";
    return metric("deployment", measured.score, `Measured from ${sources}: ships ${measured.label}. Faster shipping = fresher.`, signals);
  }

  if (cadence && src) signals.push({ text: `Release cadence: ${cadence}`, sourceUrl: src });
  const s = cadence && src ? cadenceScore(cadence) : null;
  if (s === null) return metric("deployment", null, cadence ? `Release cadence "${cadence}" couldn't be mapped to a score.` : "No public release cadence found.", signals);
  return metric("deployment", s, `Ships ${(cadence ?? "").toLowerCase()}. Faster shipping = fresher.`, signals);
}

export function scoreAgentic(r: Research): Metric {
  const a = r.agentic ?? {};
  const sources = (a.sources ?? []).filter(isUrl);
  const claims = [
    { label: "Public API", value: a.public_api ?? null, keywords: ["api", "developer", "docs", "graphql"], penalty: 35 },
    { label: "OpenAPI docs", value: a.openapi_docs ?? null, keywords: ["openapi", "swagger", "api-catalog", "spec"], penalty: 25 },
    { label: "MCP server", value: a.mcp_server ?? null, keywords: ["mcp"], penalty: 40 },
  ].map((claim) => ({
    ...claim,
    source: claim.value === true ? (sources.find((url) => claim.keywords.some((keyword) => url.toLowerCase().includes(keyword))) ?? null) : null,
  }));
  const sourced = claims.filter((claim) => claim.value === true && claim.source);
  const explicitlyFalse = claims.filter((claim) => claim.value === false);
  if (!sourced.length && !explicitlyFalse.length) return metric("agentic", null, "No sourced public info on APIs or MCP.", []);

  const signals = sourced.map((claim) => ({ text: `${claim.label}: found`, sourceUrl: claim.source! }));
  const s = 100 - sourced.reduce((total, claim) => total + claim.penalty, 0);
  const parts: string[] = [];
  if (sourced.length) parts.push(`${sourced.map((claim) => claim.label).join(" and ")} found in the sources checked.`);
  if (explicitlyFalse.length) parts.push(`No ${explicitlyFalse.map((claim) => claim.label).join(" or ")} found in the sources checked.`);
  const unknown = claims.filter((claim) => claim.value === null || (claim.value === true && !claim.source));
  if (unknown.length) parts.push(`${unknown.map((claim) => claim.label).join(" and ")} status unknown in the sources checked.`);
  return metric("agentic", s, parts.join(" "), signals);
}

/** Applies fixed weights + reweighting rule. Mutates usedWeight. */
export function combine(metrics: Metric[]): { score: number | null; incomplete: boolean; missingMetrics: string[] } {
  const sec = metrics.find((m) => m.key === "security")!;
  const others = metrics.filter((m) => m.key !== "security");
  const avail = others.filter((m) => !m.noData);
  const missingMetrics = metrics.filter((m) => m.noData).map((m) => m.name);
  for (const m of others) m.usedWeight = m.noData || !avail.length ? 0 : 40 / avail.length;
  sec.usedWeight = avail.length ? 60 : 100;
  if (sec.noData || sec.score === null) return { score: null, incomplete: true, missingMetrics };
  const total = (sec.usedWeight / 100) * sec.score + avail.reduce((acc, m) => acc + (m.usedWeight / 100) * (m.score ?? 0), 0);
  return { score: Math.round(clamp(total)), incomplete: false, missingMetrics };
}

export function buildScore(r: Research, news: NewsArticle[], now: number, official: OfficialRecords = {}, companyName = "") {
  ({ research: r, news } = splitIncidents(r, news));
  const metrics = [
    scoreSecurity(r, news, now, official.sec ?? [], companyName),
    scoreAgentic(r),
    scoreDeployment(r, official.changelog ?? null, now, official.github ?? null),
    scoreVulnerabilities(r, now, official.nvd ?? null, official.cves ?? [], official.kev ?? null, official.csaf ?? null),
    scoreReliability(r, now),
  ];
  return { metrics, ...combine(metrics) };
}
