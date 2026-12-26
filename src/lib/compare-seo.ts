import { ogImageCacheKey } from "./company-seo";
import { comparableScores } from "./ranking";
import { displayScore, reportWarning } from "./score-display";
import { sanitizeText } from "./safe-text";
import { COOKED_EXPLAINER, cookedLevel } from "./levels";
import { assessReviewPending } from "./review-pending";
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
  if (!comparableScores(a, b))
    return "A difference requires two current percentiles from the same comparison group.";
  const diff = a.score - b.score;
  if (diff === 0) {
    if (a.rawScore != null && b.rawScore != null && a.rawScore !== b.rawScore) {
      const first = a.rawScore < b.rawScore ? a : b;
      return `Both display ${displayScore(a)}. ${sanitizeText(first.company.name, 120)} ranks ahead on raw points.`;
    }
    return `${sanitizeText(a.company.name, 120)} and ${sanitizeText(b.company.name, 120)} are tied at ${displayScore(a)}.`;
  }
  return diff < 0
    ? `${sanitizeText(a.company.name, 120)} is ${Math.abs(diff)} pts fresher than ${sanitizeText(b.company.name, 120)}.`
    : `${sanitizeText(b.company.name, 120)} is ${diff} pts fresher than ${sanitizeText(a.company.name, 120)}.`;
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
  const imageUrl =
    hasPair && primary && secondary
      ? `${cleanOrigin}/api/public/compare-card?a=${encodeURIComponent(cleanA!)}&b=${encodeURIComponent(cleanB!)}&d=2&v=${encodeURIComponent(ogImageCacheKey(primary) + "-" + ogImageCacheKey(secondary))}`
      : null;
  const nameA = primary?.company.name?.trim() || cleanA || COMPARE_PRESETS[0]!.a;
  const nameB = secondary?.company.name?.trim() || cleanB || COMPARE_PRESETS[0]!.b;

  const scoredA = primary && !primary.incomplete && primary.score !== null;
  const scoredB = secondary && !secondary.incomplete && secondary.score !== null;

  let title = "Head-to-Head Software Risk Comparison — Boomer Index";
  let description =
    "Compare two SaaS, AI lab, or cloud vendors side by side across AI-native work, release trends, Security posture, Email & web hygiene, CVE fix speed, Deployment cadence, Reliability, and Agentic readiness.";

  if (hasPair && primary && secondary && scoredA && scoredB) {
    const levelA = cookedLevel(primary.score!);
    const levelB = cookedLevel(secondary.score!);
    const reviewA = assessReviewPending(primary);
    const reviewB = assessReviewPending(secondary);
    const labelA = reportWarning(primary, reviewA.pending) ?? levelA.name;
    const labelB = reportWarning(secondary, reviewB.pending) ?? levelB.name;
    const scoreTagA = [displayScore(primary), reportWarning(primary, reviewA.pending)]
      .filter(Boolean)
      .join(" · ");
    const scoreTagB = [displayScore(secondary), reportWarning(secondary, reviewB.pending)]
      .filter(Boolean)
      .join(" · ");
    title = `${nameA} (${scoreTagA}) vs ${nameB} (${scoreTagB}) — Boomer Index`;
    description = `${compareDeltaHeadline(primary, secondary)} ${nameA}: ${displayScore(primary)} (${labelA}) vs ${nameB}: ${displayScore(secondary)} (${labelB}). ${COOKED_EXPLAINER}`;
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
      ...(imageUrl
        ? [
            { property: "og:image", content: imageUrl },
            { property: "og:image:width", content: "1200" },
            { property: "og:image:height", content: "630" },
            { name: "twitter:card", content: "summary_large_image" },
            { name: "twitter:title", content: title },
            { name: "twitter:description", content: description },
            { name: "twitter:image", content: imageUrl },
          ]
        : cleanA || cleanB
          ? [{ name: "robots", content: "noindex, follow" }]
          : []),
    ],
    links: [{ rel: "canonical", href: canonicalUrl }],
  };
}
