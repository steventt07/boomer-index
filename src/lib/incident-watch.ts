import type { HibpBreachRecord } from "./daily-hacks";
import type { NewsArticle, OfficialRecords, Research } from "./scoring";
import { classifyIncident } from "./incidents";
import { parseStrictDay } from "./strict-date";

export const DAY = 86_400_000;
export type Impact = "limited" | "serious" | "critical";
export type IncidentStatus = "active" | "contained" | "resolved" | "unknown";
export type IncidentReview = {
  id: string;
  domain: string;
  service: string;
  sources: string[];
  occurredOn: string | null;
  publishedOn: string;
  reviewedOn: string;
  role: "direct" | "supplier" | "unclear";
  finding: "confirmed" | "disputed" | "rejected" | "reported";
  status: IncidentStatus;
  impact: Impact | null;
  // Optional dated milestones. Absence never means that the incident is resolved.
  containedOn?: string;
  recoveredOn?: string;
  /** Reviewed and shown, but adds no points until the scoring method says how to count it. */
  scoreHold?: boolean;
};
export type Episode = IncidentReview & {
  firstSeen: string;
  basis: "review" | "catalog" | "filing" | "report" | "supplier";
  headline?: string;
};
export type Watch = {
  level: "urgent" | "review" | "none" | "unknown";
  asOf: string;
  stale: boolean;
  incidents: Episode[];
  /** Links a person read and threw out. Kept so the same report is not flagged again. */
  dismissed?: string[];
};
export type Report = {
  headline: string;
  published_on: string;
  source_url: string;
  product?: string | null;
};
export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);
export function validDay(value: string | undefined | null, now: number): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return parseStrictDay(value, now) === value;
}
export function safePublicUrl(url: string) {
  try {
    const u = new URL(url);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password;
  } catch {
    return false;
  }
}
export function directlyConfirmed(e: Episode, now: number) {
  return (
    e.role === "direct" &&
    e.finding === "confirmed" &&
    validDay(e.occurredOn, now) &&
    validDay(e.publishedOn, now) &&
    e.occurredOn <= e.publishedOn &&
    e.publishedOn <= e.reviewedOn &&
    validDay(e.reviewedOn, now)
  );
}
export function needsAttention(e: Episode, now: number) {
  return (
    e.finding !== "rejected" && (!directlyConfirmed(e, now) || !e.impact || e.status !== "resolved")
  );
}
export function watchFor(events: Episode[], now: number, available = true): Watch {
  const urgent = (e: Episode) =>
    directlyConfirmed(e, now) && e.status === "active" && e.impact === "critical";
  const priority = (e: Episode) => (urgent(e) ? 2 : needsAttention(e, now) ? 1 : 0);
  const incidents = events
    .filter((e) => e.finding !== "rejected")
    .sort(
      (a, b) =>
        priority(b) - priority(a) ||
        b.reviewedOn.localeCompare(a.reviewedOn) ||
        a.id.localeCompare(b.id),
    );
  const dismissed = [
    ...new Set(
      events
        .filter((e) => e.finding === "rejected" && e.basis === "review")
        .flatMap((e) => e.sources),
    ),
  ];
  const stale = incidents.some(
    (e) => needsAttention(e, now) && now - Date.parse(e.reviewedOn) > 7 * DAY,
  );
  return {
    level: incidents.some(urgent)
      ? "urgent"
      : incidents.some((e) => needsAttention(e, now))
        ? "review"
        : available
          ? "none"
          : "unknown",
    asOf: dayOf(now),
    stale,
    incidents,
    ...(dismissed.length ? { dismissed } : {}),
  };
}
const disputed =
  /\b(?:den(?:y|ies|ied)|false claim|no (?:evidence|sign|indication|confirmation)|not breached|refutes?|debunks?)\b/i;
const noEvent = /^\s*(?:none|n\/a|no (?:known|reported|verified|confirmed|publicly disclosed))\b/i;
export type IncidentInputs = {
  domain: string;
  now: number;
  research?: Research;
  news?: NewsArticle[];
  official?: OfficialRecords;
  verified?: HibpBreachRecord[];
  reports?: Report[];
  previous?: Episode[];
  reviews?: readonly IncidentReview[];
};
// Only operator-reviewed records and explicitly verified, exact-domain HIBP records
// establish a direct event. Search results cannot grant themselves that authority.
export function reconcileIncidents(input: IncidentInputs): Episode[] {
  const { domain, now } = input;
  const today = dayOf(now);
  const byId = new Map<string, Episode>();
  const byUrl = new Map<string, string>();
  const add = (incident: Episode) => {
    byId.set(incident.id, incident);
    for (const url of incident.sources) byUrl.set(url, incident.id);
  };
  for (const e of input.previous ?? []) {
    if (e.domain !== domain || !validDay(e.reviewedOn, now)) continue;
    if (
      e.status === "active" ||
      e.status === "contained" ||
      now - Date.parse(e.reviewedOn) <= 1825 * DAY
    )
      add(e);
  }
  // Revisions are explicit and chronological. A later headline cannot close a reviewed event.
  for (const r of [...(input.reviews ?? [])].sort((a, b) =>
    a.reviewedOn.localeCompare(b.reviewedOn),
  )) {
    if (
      r.domain !== domain ||
      !validDay(r.reviewedOn, now) ||
      !r.sources.length ||
      !r.sources.every(safePublicUrl)
    )
      continue;
    const matches = new Set([
      r.id,
      ...r.sources.map((url) => byUrl.get(url)).filter((id): id is string => !!id),
    ]);
    const prior = [...matches].map((id) => byId.get(id)).filter((e): e is Episode => !!e);
    if (prior.some((e) => e.basis === "review" && e.reviewedOn > r.reviewedOn)) continue;
    // An unverified conflicting report cannot erase a previously verified episode.
    if (
      r.finding !== "confirmed" &&
      r.finding !== "rejected" &&
      prior.some((e) => e.finding === "confirmed")
    )
      continue;
    if (
      r.finding === "confirmed" &&
      prior.some((e) => e.status === "active" && e.role === "direct" && e.impact === "critical") &&
      (r.status === "unknown" || r.impact === null || r.role === "unclear")
    )
      continue;
    if (
      r.finding === "confirmed" &&
      (!validDay(r.occurredOn, now) ||
        !validDay(r.publishedOn, now) ||
        r.occurredOn > r.publishedOn ||
        r.publishedOn > r.reviewedOn)
    )
      continue;
    if (
      r.containedOn &&
      (!validDay(r.containedOn, now) ||
        r.containedOn < (r.occurredOn ?? "") ||
        r.containedOn > r.reviewedOn)
    )
      continue;
    if (
      r.recoveredOn &&
      (!validDay(r.recoveredOn, now) ||
        r.recoveredOn < (r.containedOn ?? r.occurredOn ?? "") ||
        r.recoveredOn > r.reviewedOn)
    )
      continue;
    for (const id of matches) byId.delete(id);
    add({
      ...r,
      basis: "review",
      firstSeen: [today, ...prior.map((e) => e.firstSeen)].sort()[0]!,
      sources: [...new Set([...r.sources, ...prior.flatMap((e) => e.sources)])],
    });
  }
  for (const h of input.verified ?? []) {
    if (
      h.domain !== domain ||
      !validDay(h.breachDate, now) ||
      !validDay(h.addedDate, now) ||
      h.addedDate < h.breachDate ||
      !h.sourceUrl.startsWith("https://haveibeenpwned.com/PwnedWebsites#")
    )
      continue;
    const prev = byId.get(byUrl.get(h.sourceUrl) ?? "");
    if (prev?.basis === "review") continue;
    // Use explicit data classes, never infer that an attack is ongoing from its publication.
    const sensitive = h.dataClasses.some((d) =>
      /passwords|credit cards|bank account|social security|medical|authentication tokens/i.test(d),
    );
    const impact =
      sensitive && h.pwnCount >= 100000
        ? "critical"
        : sensitive || h.pwnCount > 0
          ? "serious"
          : null;
    add({
      domain,
      id: prev?.id ?? h.sourceUrl,
      service: h.title,
      sources: [h.sourceUrl],
      occurredOn: h.breachDate,
      publishedOn: h.addedDate,
      reviewedOn: prev?.basis === "catalog" ? prev.reviewedOn : today,
      firstSeen: prev?.firstSeen ?? today,
      role: "direct",
      finding: "confirmed",
      status: "unknown",
      impact,
      basis: "catalog",
    });
  }
  const report = (
    url: string,
    title: string,
    date: string | null | undefined,
    basis: Episode["basis"],
  ) => {
    if (
      !safePublicUrl(url) ||
      !title ||
      noEvent.test(title) ||
      classifyIncident(title) === "availability"
    )
      return;
    const prev = byId.get(byUrl.get(url) ?? "");
    if (prev?.basis === "review" || prev?.basis === "catalog") return;
    if (prev?.basis === "filing" && basis === "report") return;
    const finding = disputed.test(title) ? "disputed" : "reported";
    const publishedOn = validDay(date?.slice(0, 10), now) ? date!.slice(0, 10) : "";
    const headline = title.slice(0, 300);
    const unchanged =
      prev &&
      prev.finding === finding &&
      prev.publishedOn === publishedOn &&
      prev.basis === basis &&
      prev.headline === headline;
    add({
      domain,
      id: prev?.id ?? url,
      service: domain,
      headline,
      sources: [url],
      occurredOn: null,
      publishedOn,
      reviewedOn: unchanged ? prev.reviewedOn : today,
      firstSeen: prev?.firstSeen ?? today,
      role: basis === "supplier" ? "supplier" : "unclear",
      finding,
      status: "unknown",
      impact: null,
      basis,
    });
  };
  for (const b of input.research?.breaches ?? [])
    if (b?.source) report(b.source, b.summary ?? "", b.date, "report");
  for (const a of input.news ?? []) report(a.url, a.title, a.published_at, "report");
  for (const f of input.official?.sec ?? [])
    report(f.sourceUrl, "Material incident", f.filedAt, "filing");
  for (const s of input.official?.subprocessorBreaches ?? [])
    report(s.sourceUrl, s.incidentSummary, s.incidentDate, "supplier");
  for (const h of input.reports ?? [])
    report(h.source_url, h.headline, h.published_on, h.product === "sec_8k" ? "filing" : "report");
  // Keep the review queue bounded. Never evict confirmed history or reviewed dispositions.
  const all = [...byId.values()];
  const pending = all
    .filter((e) => e.basis !== "review" && e.basis !== "catalog")
    .sort((a, b) => b.publishedOn.localeCompare(a.publishedOn) || a.id.localeCompare(b.id));
  return [
    ...all.filter((e) => e.basis === "review" || e.basis === "catalog"),
    ...pending.slice(0, 40),
  ];
}
