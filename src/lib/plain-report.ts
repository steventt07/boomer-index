// Turns a saved report into plain words. Pure and browser-safe: no network, no I/O, no scoring.
// Two answers, a place in line and a few linked facts. Every sentence comes from a fixed rule, and
// no rule may say more than the saved signal it was built from.
import type { BoomerResult, Metric, MetricKey, Signal } from "./scoring";
import type { ReviewPendingAssessment, ReviewPendingReason } from "./review-pending";
import { hostLabel } from "./url-host";
import { safePublicUrl } from "./plain-url";

export const ANSWER_GROUPS = {
  ai: ["aiNative", "toolTiers", "rateOfChange", "agentic"],
  safety: ["security", "hygiene", "vulnerabilities"],
} as const satisfies Record<string, readonly MetricKey[]>;
export type AnswerId = keyof typeof ANSWER_GROUPS;

export const ANSWER_QUESTIONS: Record<AnswerId, string> = {
  ai: "Is it keeping up with AI?",
  safety: "Does it look secure from the outside?",
};

/**
 * Cut-offs on the 0 to 100 metric scale, where 0 is best. They pick words, never numbers.
 * Use stored weights to keep earlier reports tied to their own method.
 */
const CUTS: Record<AnswerId, { good: number; mixed: number }> = {
  ai: { good: 48, mixed: 65 },
  safety: { good: 25, mixed: 50 },
};

export type AnswerLevel = "good" | "mixed" | "bad" | "review" | "unknown";
const WORDS: Record<AnswerId, Record<AnswerLevel, string>> = {
  ai: {
    good: "Mostly yes",
    mixed: "Partly",
    bad: "Few signs yet",
    review: "Still checking",
    unknown: "Couldn’t check",
  },
  safety: {
    good: "Mostly yes",
    mixed: "Partly",
    bad: "Not really",
    review: "Still checking",
    unknown: "Couldn’t check",
  },
};

export type Answer = {
  id: AnswerId;
  question: string;
  level: AnswerLevel;
  words: string;
  /** One short line when the word alone could mislead. */
  note: string | null;
};

const metricOf = (result: Pick<BoomerResult, "metrics">, key: MetricKey) =>
  result.metrics.find((metric) => metric.key === key);
const scored = (metric: Metric | undefined): metric is Metric & { score: number } =>
  metric !== undefined && !metric.noData && metric.score !== null;

/** False when we never found enough dated releases, so the number is mostly a stand-in. */
export function knowsShipping(metric: Metric | undefined): boolean {
  if (!scored(metric)) return false;
  const shipping = metric.breakdown?.find((item) => item.label === "Shipping acceleration");
  return shipping ? shipping.status !== "unknown" : true;
}

/** False when most of the checklist could not be read. A default is not an observation. */
function knowsAgentic(metric: Metric | undefined): boolean {
  if (!scored(metric)) return false;
  const list = metric.breakdown?.filter(
    (item) => item.label !== "Is Agentic" && item.maxPoints > 0,
  );
  if (!list?.length) return true;
  const total = list.reduce((sum, item) => sum + item.maxPoints, 0);
  const unread = list
    .filter((item) => item.status === "unknown")
    .reduce((sum, item) => sum + item.maxPoints, 0);
  return unread <= total / 2;
}

/** Metrics that say something real about the question. A stand-in number is not evidence. */
function evidenceFor(result: Pick<BoomerResult, "metrics">, id: AnswerId) {
  return ANSWER_GROUPS[id]
    .map((key) => metricOf(result, key))
    .filter(scored)
    .filter((metric) =>
      metric.key === "rateOfChange"
        ? knowsShipping(metric)
        : metric.key === "agentic"
          ? knowsAgentic(metric)
          : true,
    );
}

function groupLevel(result: Pick<BoomerResult, "metrics">, id: AnswerId): AnswerLevel {
  const used = evidenceFor(result, id);
  // Security posture is what the question is really about. Without it, the rest is too thin.
  if (!used.length || (id === "safety" && !used.some((m) => m.key === "security"))) {
    return "unknown";
  }
  // Since v11, small fix samples have reduced weight. Earlier reports redistributed missing weights.
  const hasNativeMetric = result.metrics.some((m) => m.key === "aiNative");
  const weightOf = (m: Metric) => (hasNativeMetric ? m.usedWeight : m.baseWeight);
  const weight = used.reduce((sum, metric) => sum + weightOf(metric), 0);
  if (weight === 0) return "unknown";
  const value = used.reduce((sum, metric) => sum + metric.score * weightOf(metric), 0) / weight;
  if (id === "ai" && hasNativeMetric) {
    if (!used.some((m) => m.key === "aiNative")) return "unknown";
    return value <= 25 ? "good" : value <= 50 ? "mixed" : "bad";
  }
  return value <= CUTS[id].good ? "good" : value <= CUTS[id].mixed ? "mixed" : "bad";
}

const SO_FAR: Partial<Record<AnswerLevel, string>> = {
  good: "The checks we finished look good so far.",
  mixed: "The checks we finished are mixed so far.",
  bad: "The checks we finished look weak so far.",
};

export function plainAnswers(
  result: Pick<BoomerResult, "metrics">,
  review: Pick<ReviewPendingAssessment, "pending">,
): [Answer, Answer] {
  const change = metricOf(result, "rateOfChange");
  const aiFound = groupLevel(result, "ai");
  // A weak website check alone is no proof that a company ignores AI. Say so only when we saw how often it ships.
  const ai = aiFound === "bad" && !knowsShipping(change) ? "unknown" : aiFound;
  const safety = groupLevel(result, "safety");
  const aiNote =
    ai === "unknown"
      ? "We found too little to go on. That is not proof it does nothing."
      : scored(change) && !knowsShipping(change)
        ? "We couldn’t check how often it puts out updates."
        : null;
  const underReview = review.pending && safety !== "unknown";
  const answer = (id: AnswerId, level: AnswerLevel, note: string | null): Answer => ({
    id,
    question: ANSWER_QUESTIONS[id],
    level,
    words: WORDS[id][level],
    note,
  });
  return [
    answer("ai", ai, aiNote),
    answer(
      "safety",
      underReview ? "review" : safety,
      underReview
        ? SO_FAR[safety]!
        : safety === "unknown"
          ? "We found too few public facts about its security."
          : null,
    ),
  ];
}

/** Explains answers that seem to disagree with the score. Null when they line up. */
export function mismatchNote(score: number | null, answers: readonly Answer[]): string | null {
  if (score === null) return null;
  const ai = answers.find((a) => a.id === "ai")!.level;
  const safety = answers.find((a) => a.id === "safety")!.level;
  const weak = (level: AnswerLevel) => level === "bad" || level === "unknown";
  const strong = (level: AnswerLevel) => level === "good";
  if (score <= 40 && ai === "unknown" && !weak(safety)) {
    return "Why is the score still low? It is a place in line, and the checks we could do count too.";
  }
  if (score <= 40 && weak(ai) && !weak(safety)) {
    return "Why is the score still low? It is a place in line. Many companies show few AI signs, so the other checks help decide the order.";
  }
  if (score <= 40 && weak(safety)) {
    return "Why is the score still low? It is a place in line, and other checks count too.";
  }
  if (score >= 61 && strong(ai)) {
    return "Why is the score still high? It is a place in line, and security and other checks count too.";
  }
  if (score >= 61 && strong(safety)) {
    return "Why is the score still high? It is a place in line. Many companies do well on security, so the AI checks decide who falls behind.";
  }
  return null;
}

/**
 * The score is a rank among companies scored the same way. Ties share a place, so we say "about".
 * Scores from an older method were never ranked, and we say that instead.
 */
export function rankLine(
  result: Pick<BoomerResult, "score" | "incomplete" | "rankPool" | "scoreBasis">,
) {
  if (result.incomplete || result.score === null) return null;
  if (result.scoreBasis === "unavailable")
    return "This is the raw score. The ranking is temporarily unavailable.";
  if (result.scoreBasis === "singleton" || (result.rankPool && result.rankPool.size < 2))
    return "This is the raw score. There are too few comparable companies to rank it.";
  if (!result.rankPool) {
    return "This score uses an older method, so we can’t say where it ranks yet.";
  }
  const { rank, companiesAtRank, totalRanks } = result.rankPool;
  if (rank && totalRanks && companiesAtRank) {
    if (totalRanks === 1) return `All ${companiesAtRank} companies share rank #1.`;
    return companiesAtRank > 1
      ? `${companiesAtRank} companies share rank #${rank}.`
      : `Rank #${rank}.`;
  }
  const score = Math.round(result.score);
  if (score <= 0) return "One of the freshest companies we’ve scored.";
  if (score >= 100) return "One of the most cooked companies we’ve scored.";
  if (score === 50) return "Right in the middle of the companies we’ve scored.";
  return score < 50
    ? `Fresher than about ${100 - score}% of the companies we’ve scored.`
    : `More cooked than about ${score}% of the companies we’ve scored.`;
}

/** One plain sentence with its proof linked in the middle. */
export type PlainFact = {
  metric: MetricKey;
  tone: "good" | "bad" | "neutral";
  before: string;
  proof: string;
  after: string;
  url: string;
};
type Said = Pick<PlainFact, "tone" | "before" | "proof" | "after">;

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
function monthOf(day: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})/.exec(day ?? "");
  const month = match && MONTHS[Number(match[2]) - 1];
  return match && month ? `${month} ${match[1]}` : null;
}
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const say = (tone: Said["tone"], before: string, proof: string, after = "."): Said => ({
  tone,
  before,
  proof,
  after,
});

// A page about reporting holes is proof that there is a way to do it, whatever the signal says.
const REPORTING_PAGE = /disclos|vulnerab|bounty|security\.txt|report-a|responsible/i;

type Rule = {
  metric: MetricKey;
  match: RegExp;
  say: (match: RegExpExecArray, signal: Signal) => Said | null;
};

// Order is priority inside each metric. A signal that no rule covers stays in the full details.
// News headlines and disclosed incidents are left out on purpose: shortening "allegedly" or
// "a supplier says" is how a claim gets stronger than its source.
const RULES: readonly Rule[] = [
  {
    metric: "rateOfChange",
    match: /^Dated releases: (\d+) in the last 90 days vs (\d+) in the 90 days before$/,
    say: ([, now, before]) => {
      const recent = Number(now);
      const earlier = Number(before);
      const tail =
        recent > earlier
          ? ` in 90 days, up from ${earlier} before that.`
          : recent < earlier
            ? ` in 90 days, down from ${earlier} before that.`
            : " in 90 days, the same as before.";
      return say(
        recent >= earlier ? "good" : "bad",
        "It posted ",
        `dated updates on ${count(recent, "day", "days")}`,
        tail,
      );
    },
  },
  {
    metric: "agentic",
    match: /^Is Agentic \(Vercel\/Ora[^)]*\): \d+\/100 \(([^)]+)\)$/,
    say: ([, verdict]) => {
      const text = verdict!.toLowerCase();
      if (text.startsWith("ready"))
        return say(
          "good",
          "An outside test found its site ",
          "ready for AI helpers",
          ", with some gaps.",
        );
      if (text.includes("blockers"))
        return say(
          "neutral",
          "An outside test found AI helpers ",
          "can use its site, but hit big blocks",
          ".",
        );
      if (text.includes("struggle"))
        return say(
          "bad",
          "An outside test says AI helpers ",
          "are likely to struggle",
          " with its site.",
        );
      return null;
    },
  },
  {
    metric: "agentic",
    match: /^MCP server: found\b/,
    say: () => say("good", "We found ", "a tool that lets AI helpers connect", "."),
  },
  {
    metric: "agentic",
    match: /^Public API: found\b/,
    say: () => say("good", "We found ", "a way for other apps to connect", "."),
  },
  {
    metric: "rateOfChange",
    match: /^Founded (\d{4}) \((pre|post)-AI\)$/,
    say: ([, year, era]) =>
      era === "pre"
        ? say(
            "neutral",
            "It was ",
            `founded in ${year}`,
            ", before the AI boom, and our score counts that.",
          )
        : say("good", "It was ", `founded in ${year}`, ", in the AI era."),
  },
  {
    metric: "security",
    match: /^SEC filing 8-K \((\d{4}-\d{2}-\d{2})\): Item 1\.05 material cybersecurity incident$/,
    say: ([, day]) =>
      say(
        "bad",
        "It ",
        "told the US markets regulator about a serious cyber incident",
        ` in ${monthOf(day)}.`,
      ),
  },
  {
    metric: "security",
    match: /^No public bug bounty or disclosure program found$/,
    say: (_, signal) =>
      REPORTING_PAGE.test(signal.sourceUrl)
        ? null
        : say("bad", "We found ", "no public program for reporting security holes", "."),
  },
  {
    metric: "security",
    match: /^Verified bug bounty program\b/,
    say: () =>
      say("good", "It has ", "a program that rewards people who report security holes", "."),
  },
  {
    metric: "security",
    match:
      /^(?:Verified vulnerability disclosure program|Has a bug bounty or vulnerability disclosure program)\b/,
    say: () => say("good", "It has ", "a program for reporting security holes", "."),
  },
  {
    metric: "security",
    match: /^FedRAMP Authorized\b/,
    say: () =>
      say("good", "The US government has ", "cleared some of its services for government use", "."),
  },
  {
    metric: "vulnerabilities",
    match: /^CISA KEV lists (\d+) .+ CVEs? added in the last 3 years\b/,
    say: ([, n]) =>
      say(
        "bad",
        "The US government lists ",
        count(Number(n), "hole in its products", "holes in its products"),
        " that attackers have used in the past three years.",
      ),
  },
  {
    metric: "hygiene",
    match: /^DMARC \([^)]*\): DMARC enforced \(p=reject\)/,
    say: () => say("good", "It ", "tells mail apps to block fake email", " sent in its name."),
  },
  {
    metric: "hygiene",
    match: /^DMARC \([^)]*\): DMARC set to p=quarantine/,
    say: () => say("good", "It ", "tells mail apps to treat fake email as spam", "."),
  },
  {
    metric: "hygiene",
    match: /^DMARC \([^)]*\): No DMARC\b/i,
    say: () => say("bad", "We found ", "no rule against fake email", " sent in its name."),
  },
];

/** Every saved signal in a metric that a rule can say safely, best rule first. */
export function plainFacts(result: Pick<BoomerResult, "metrics">, key: MetricKey): PlainFact[] {
  const metric = metricOf(result, key);
  if (!metric) return [];
  const facts: PlainFact[] = [];
  if (key === "aiNative" && metric.aiNative) {
    const { modelCredit, productCredit, deploymentChecks } = metric.aiNative;
    const modelWins = modelCredit !== null && modelCredit >= (productCredit ?? 0);
    const signal = metric.signals.find((s) => s.aiEvidence === (modelWins ? "model" : "product"));
    const url = signal && safePublicUrl(signal.sourceUrl);
    if (url && (modelCredit !== null || productCredit !== null)) {
      facts.push({
        metric: key,
        tone: metric.aiNative.credit >= 50 ? "good" : "neutral",
        before: "Its ",
        proof: modelWins ? "model benchmark" : "product results",
        after: ` earned ${Number(Math.max(modelCredit ?? 0, productCredit ?? 0).toFixed(2))} out of 100 AI credit points before internal use.`,
        url,
      });
    }
    const internal = metric.signals.find((s) => s.aiEvidence === "deployment");
    const source = internal && safePublicUrl(internal.sourceUrl);
    if (source && deploymentChecks > 0)
      facts.push({
        metric: key,
        tone: "neutral",
        before: "Public sources document ",
        proof: `${deploymentChecks} of the 6 practices`,
        after: " we check for internal AI use.",
        url: source,
      });
  }
  for (const rule of RULES) {
    if (rule.metric !== key) continue;
    for (const signal of metric.signals) {
      const match = rule.match.exec(signal.text);
      const url = match && safePublicUrl(signal.sourceUrl);
      const said = match && url ? rule.say(match, signal) : null;
      if (said && url) {
        facts.push({ metric: key, ...said, url });
        break;
      }
    }
  }
  return facts;
}

/**
 * Two or three reasons: one per question, then the next best. Reports we are still checking are
 * never reasons. They have their own headline and section.
 */
export function plainWhy(result: Pick<BoomerResult, "score" | "metrics">, most = 3): PlainFact[] {
  const weakFirst = (result.score ?? 0) > 50;
  const order = weakFirst ? ["bad", "neutral", "good"] : ["good", "neutral", "bad"];
  const rank = (fact: PlainFact) => order.indexOf(fact.tone);
  const ranked = (id: AnswerId) =>
    ANSWER_GROUPS[id].flatMap((key) => plainFacts(result, key)).sort((a, b) => rank(a) - rank(b));
  const ai = ranked("ai");
  const safety = ranked("safety");
  const rest = [...safety.slice(1), ...ai.slice(1)].sort((a, b) => rank(a) - rank(b));
  return [...ai.slice(0, 1), ...safety.slice(0, 1), ...rest].slice(0, most);
}

/** Plain names for the metrics behind each answer. The full names stay in the details. */
export const METRIC_QUESTIONS: Record<MetricKey, string> = {
  aiNative: "What work does its AI do?",
  toolTiers: "How modern are its tools?",
  rateOfChange: "Is it speeding up?",
  agentic: "Can AI helpers work with it?",
  security: "Does it look after security?",
  hygiene: "Are its email and website set up safely?",
  vulnerabilities: "Does it fix known security holes?",
  deployment: "How often does it put out updates?",
  reliability: "Does its service stay up?",
};

const leadingNumber = (text: string) => Number(/^\d+/.exec(text)?.[0] ?? 0);

/** Takes the place of the level name while something is still being checked. */
export function reviewHeadline(review: Pick<ReviewPendingAssessment, "details">): string {
  const reports = review.details
    .filter((d) => d.kind !== "kev")
    .reduce((sum, d) => sum + leadingNumber(d.text), 0);
  if (reports > 0) return `Still checking ${count(reports, "report", "reports")}`;
  const holes = review.details.find((d) => d.kind === "kev");
  const total = holes ? leadingNumber(holes.text) : 0;
  return total > 0
    ? `Still checking ${count(total, "security hole", "security holes")}`
    : "Still checking";
}
/** Said once, right under the headline. */
export const reviewLine = (review: Pick<ReviewPendingAssessment, "details">) =>
  `The score may move once ${/ 1 /.test(reviewHeadline(review)) ? "it is" : "they are"} checked.`;

export type Waiting = { text: string; sources: { label: string; url: string }[] };

function waitingText({ kind, text }: ReviewPendingReason): string {
  const n = leadingNumber(text);
  if (kind === "report") {
    return `${count(n, "report", "reports")} of a possible security problem. We have not checked ${n === 1 ? "it" : "them"} yet, so please read ${n === 1 ? "it as a report, not a fact" : "them as reports, not facts"}.`;
  }
  if (kind === "filing") {
    return `${count(n, "notice", "notices")} to the US markets regulator about a cyber incident. We still have to check what ${n === 1 ? "it means" : "they mean"} for the score.`;
  }
  // Never mentions the dates on that list: they bind US government agencies, not the company.
  const dated = Number(/;\s*(\d+)\s+(?:has|have)\s+a dated vendor fix/i.exec(text)?.[1] ?? 0);
  return `${count(n, "security hole", "security holes")} in its products on a US government list of holes attackers have used. ${
    dated > 0 ? `We found a dated fix for ${dated} so far` : "We have not found dated fixes yet"
  }. A fix may exist that we have not found.`;
}

/** What is still being checked, with its sources. Headlines are quoted, never reworded. */
export function waitingFor(result: BoomerResult, review: ReviewPendingAssessment): Waiting[] {
  const headlines = new Map<string, string>();
  for (const signal of metricOf(result, "security")?.signals ?? []) {
    const title =
      /^News:\s*(.+?)(?:\s*\((?:\d{4}[\d-]*|date unknown)\))?(?:\s*·\s*\d+\s*sources)?$/i.exec(
        signal.text,
      )?.[1];
    const url = safePublicUrl(signal.sourceUrl);
    if (title && url) headlines.set(url, title);
  }
  return review.details.map((detail) => ({
    text:
      waitingText(detail) +
      (detail.kind !== "kev" && leadingNumber(detail.text) > detail.sources.length
        ? ` Links to ${detail.sources.length} of them are below.`
        : ""),
    sources: detail.sources.flatMap((raw) => {
      const url = safePublicUrl(raw);
      if (!url) return [];
      const title = headlines.get(url);
      const host = hostLabel(url);
      return [{ url, label: title ? `“${title}” (${host})` : `A page on ${host}` }];
    }),
  }));
}

/** True when the saved wording uses a date that binds US government agencies, not the company. */
export const mentionsAgencyDate = (result: Pick<BoomerResult, "metrics">) =>
  result.metrics.some(
    (metric) =>
      /CISA due date|past due/i.test(metric.explanation) ||
      metric.signals.some((signal) => /CISA due date|past due/i.test(signal.text)),
  );
export const AGENCY_DATE_NOTE =
  "“CISA due date” is a deadline for US government agencies to update their own systems. It is not a deadline for this company.";
