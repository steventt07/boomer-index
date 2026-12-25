import { displayScore, reportWarning } from "./score-display";
import { COOKED_EXPLAINER, cookedLevel } from "./levels";
import { assessReviewPending, assessThinEvidence, THIN_EVIDENCE_TAG } from "./review-pending";
import { WEIGHTS, type BoomerResult } from "./scoring";
import { canonicalCompanyPath, normalizePublicDomain } from "./trust-policy";

function cleanCompanyDomain(rawDomain: string): string {
  return (
    normalizePublicDomain(rawDomain) ??
    rawDomain
      .trim()
      .toLowerCase()
      .replace(/^www\./, "")
  );
}

export const companyPagePath = canonicalCompanyPath;

const OG_DESIGN = 2;

export function ogImageCacheKey(
  result: Pick<BoomerResult, "methodVersion" | "researchedAt"> &
    Partial<
      Pick<
        BoomerResult,
        "metrics" | "incidentWatch" | "pendingBreachAlert" | "company" | "score" | "rankPool"
      >
    >,
): string {
  const base = `${result.methodVersion ?? "legacy"}_${result.researchedAt}`;
  const rankTag =
    result.rankPool && result.rankPool.size >= 2 && typeof result.score === "number"
      ? `_r${result.score}`
      : "";
  if (!Array.isArray(result.metrics)) return `${base}${rankTag}`;
  const fullResult = result as BoomerResult;
  const review = assessReviewPending(fullResult);
  const thin = assessThinEvidence(fullResult);
  const extra =
    (fullResult.feedUnavailable ? "_ru1" : "") +
    (fullResult.annualControl ? "_limited" : "") +
    (fullResult.scoreBasis && fullResult.scoreBasis !== "percentile"
      ? "_" + fullResult.scoreBasis
      : "");
  if (!review.pending && !thin.thin && !rankTag) return base + extra;
  return `${base}${rankTag}${review.pending ? "_rp1" : ""}${thin.thin ? "_te1" : ""}${extra}`;
}

export function companyOgImagePath(
  rawDomain: string,
  result: Pick<BoomerResult, "methodVersion" | "researchedAt"> | null,
): string {
  const clean = cleanCompanyDomain(rawDomain);
  const base = `/api/public/og/${encodeURIComponent(clean)}.png`;
  // Social sites cache by address, so a new card design needs a new address.
  return result
    ? `${base}?v=${encodeURIComponent(ogImageCacheKey(result))}&d=${OG_DESIGN}`
    : `${base}?d=${OG_DESIGN}`;
}

export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function buildCompanyPageHead(
  rawDomain: string,
  result: BoomerResult | null,
  origin = "https://boomerindex.com",
) {
  const cleanOrigin = (/^https?:\/\//i.test(origin) ? origin : "https://boomerindex.com").replace(
    /\/+$/,
    "",
  );
  const cleanDomain = cleanCompanyDomain(rawDomain);
  const path = companyPagePath(cleanDomain);
  const canonicalUrl = `${cleanOrigin}${path}`;
  const imageUrl = `${cleanOrigin}${companyOgImagePath(cleanDomain, result)}`;

  const companyName = result?.company.name?.trim() || cleanDomain;
  const level =
    result && !result.incomplete && result.score !== null ? cookedLevel(result.score) : null;
  const review =
    result && level ? assessReviewPending(result) : { pending: false, reasons: [], details: [] };
  const thin = result
    ? assessThinEvidence(result)
    : { thin: false, scoredMetrics: 0, totalMetrics: Object.keys(WEIGHTS).length, message: null };
  const methodLabel = result?.methodVersion ?? "legacy";
  const verdictLabel = level ? (reportWarning(result!, review.pending) ?? level.name) : null;
  const tagSuffix = thin.thin ? ` · ${THIN_EVIDENCE_TAG}` : "";

  const title =
    level && result && verdictLabel
      ? `${companyName}: ${displayScore(result)} on the Boomer Index (${verdictLabel}${tagSuffix})`
      : result
        ? `${companyName} on the Boomer Index: Incomplete`
        : `${cleanDomain} on the Boomer Index`;

  const subject = result ? companyName : cleanDomain;
  const description = `What public signals show about ${subject}'s security, hygiene, patching, shipping, reliability and API readiness. Sources linked.`;

  const imageAlt =
    level && result && verdictLabel
      ? `${companyName}: ${displayScore(result)}, ${reportWarning(result, review.pending) ? "" : "level "}${verdictLabel}${tagSuffix}. ${COOKED_EXPLAINER} Public-signal score, method ${methodLabel}`
      : result
        ? `${companyName}: Boomer Index incomplete (security data missing). Public-signal score, method ${methodLabel}`
        : `${cleanDomain} on the Boomer Index. Score any company at boomerindex.com`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Report",
    name: title,
    url: canonicalUrl,
    description,
    ...(result?.researchedAt ? { dateModified: result.researchedAt } : {}),
    publisher: {
      "@type": "Organization",
      name: "Boomer Index",
      url: cleanOrigin,
    },
    about: {
      "@type": "Organization",
      name: companyName,
      url: `https://${cleanDomain}`,
    },
  };

  return {
    title,
    description,
    canonicalUrl,
    imageUrl,
    imageAlt,
    jsonLd: result ? jsonLd : null,
    meta: !result
      ? [
          { title },
          { name: "robots", content: "noindex, follow" },
          { name: "description", content: "No saved report is available for this domain." },
        ]
      : [
          { title },
          { name: "description", content: description },
          { property: "og:title", content: title },
          { property: "og:description", content: description },
          { property: "og:type", content: "article" },
          { property: "og:url", content: canonicalUrl },
          { property: "og:image", content: imageUrl },
          { property: "og:image:type", content: "image/png" },
          { property: "og:image:width", content: "1200" },
          { property: "og:image:height", content: "630" },
          { property: "og:image:alt", content: imageAlt },
          { name: "twitter:card", content: "summary_large_image" },
          { name: "twitter:title", content: title },
          { name: "twitter:description", content: description },
          { name: "twitter:image", content: imageUrl },
          { name: "twitter:image:alt", content: imageAlt },
        ],
    links: [{ rel: "canonical", href: canonicalUrl }],
  };
}
