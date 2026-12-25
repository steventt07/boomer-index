import { COOKED_EXPLAINER, cookedLevel, cookedPercent } from "./levels";
import { assessReviewPending, REVIEW_PENDING_BADGE } from "./review-pending";
import type { BoomerResult } from "./scoring";
import { normalizePublicDomain } from "./trust-policy";

export type ComparePreset = {
  label: string;
  a: string;
  b: string;
};

export const COMPARE_PRESETS: readonly ComparePreset[] = [
  { label: "OpenAI vs Anthropic", a: "openai.com", b: "anthropic.com" },
  { label: "Stripe vs PayPal", a: "stripe.com", b: "paypal.com" },
  { label: "Cloudflare vs Fastly", a: "cloudflare.com", b: "fastly.com" },
  { label: "Datadog vs New Relic", a: "datadoghq.com", b: "newrelic.com" },
  { label: "Snowflake vs Databricks", a: "snowflake.com", b: "databricks.com" },
  { label: "GitHub vs GitLab", a: "github.com", b: "gitlab.com" },
];

function cleanOrFallbackDomain(raw: string | null | undefined): string {
  return (
    normalizePublicDomain(raw) ??
    (raw ?? "")
      .trim()
      .toLowerCase()
      .replace(/^www\./, "")
  );
}

export function comparePagePath(a: string, b: string): string {
  const cleanA = cleanOrFallbackDomain(a);
  const cleanB = cleanOrFallbackDomain(b);
  if (!cleanA || !cleanB) return "/compare";
  return `/compare?a=${encodeURIComponent(cleanA)}&b=${encodeURIComponent(cleanB)}`;
}

export function compareDeltaHeadline(a: BoomerResult, b: BoomerResult): string {
  if (a.incomplete || a.score === null || b.incomplete || b.score === null) {
    return "One or both companies lack enough public security data for a numeric delta.";
  }
  const diff = a.score - b.score;
  if (diff === 0) {
    return `${a.company.name} and ${b.company.name} are tied at ${cookedPercent(a.score)}.`;
  }
  return diff < 0
    ? `${a.company.name} is ${Math.abs(diff)} pts fresher than ${b.company.name}.`
    : `${b.company.name} is ${diff} pts fresher than ${a.company.name}.`;
}

export function buildComparePageHead(
  rawA: string | null,
  rawB: string | null,
  primary: BoomerResult | null,
  secondary: BoomerResult | null,
  origin = "https://boomerindex.com",
) {
  const cleanOrigin = (/^https?:\/\//i.test(origin) ? origin : "https://boomerindex.com").replace(
    /\/+$/,
    "",
  );
  const cleanA = normalizePublicDomain(rawA);
  const cleanB = normalizePublicDomain(rawB);
  const hasPair = Boolean(cleanA && cleanB);

  const canonicalPath = hasPair ? comparePagePath(cleanA!, cleanB!) : "/compare";
  const canonicalUrl = `${cleanOrigin}${canonicalPath}`;
  const cardA = cleanA ?? COMPARE_PRESETS[0]!.a;
  const cardB = cleanB ?? COMPARE_PRESETS[0]!.b;
  const imageUrl = `${cleanOrigin}/api/public/compare-card?a=${encodeURIComponent(cardA)}&b=${encodeURIComponent(cardB)}&d=2`;

  const nameA = primary?.company.name?.trim() || cleanA || COMPARE_PRESETS[0]!.a;
  const nameB = secondary?.company.name?.trim() || cleanB || COMPARE_PRESETS[0]!.b;

  const scoredA = primary && !primary.incomplete && primary.score !== null;
  const scoredB = secondary && !secondary.incomplete && secondary.score !== null;

  let title = "Head-to-Head Software Risk Comparison — Boomer Index";
  let description =
    "Compare two SaaS, AI lab, or cloud vendors side by side across Tool tiers, Security posture, Email & web hygiene, CVE fix speed, Deployment cadence, Reliability, and Agentic readiness.";

  if (hasPair && primary && secondary && scoredA && scoredB) {
    const levelA = cookedLevel(primary.score!);
    const levelB = cookedLevel(secondary.score!);
    const reviewA = assessReviewPending(primary);
    const reviewB = assessReviewPending(secondary);
    const labelA = reviewA.pending ? REVIEW_PENDING_BADGE : levelA.name;
    const labelB = reviewB.pending ? REVIEW_PENDING_BADGE : levelB.name;
    const scoreTagA = reviewA.pending
      ? `${cookedPercent(primary.score!)} · ${REVIEW_PENDING_BADGE}`
      : cookedPercent(primary.score!);
    const scoreTagB = reviewB.pending
      ? `${cookedPercent(secondary.score!)} · ${REVIEW_PENDING_BADGE}`
      : cookedPercent(secondary.score!);
    title = `${nameA} (${scoreTagA}) vs ${nameB} (${scoreTagB}) — Boomer Index`;
    description = `${compareDeltaHeadline(primary, secondary)} ${nameA}: ${cookedPercent(primary.score!)} (${labelA}) vs ${nameB}: ${cookedPercent(secondary.score!)} (${labelB}). ${COOKED_EXPLAINER}`;
  } else if (hasPair) {
    title = `${nameA} vs ${nameB} — Security & Risk Comparison — Boomer Index`;
    description = `Side-by-side public-signal risk comparison between ${cleanA} and ${cleanB} on Boomer Index.`;
  }

  return {
    title,
    description,
    canonicalUrl,
    imageUrl,
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:url", content: canonicalUrl },
      { property: "og:image", content: imageUrl },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: imageUrl },
    ],
    links: [{ rel: "canonical", href: canonicalUrl }],
  };
}
