import { cookedLevel } from "./levels";
import type { BoomerResult } from "./scoring";
import { normalizePublicDomain } from "./trust-policy";

export function companyPagePath(domain: string): string {
  const clean =
    normalizePublicDomain(domain) ??
    domain
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
  return `/company/${encodeURIComponent(clean)}`;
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
  const cleanDomain =
    normalizePublicDomain(rawDomain) ??
    rawDomain
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
  const path = companyPagePath(cleanDomain);
  const canonicalUrl = `${cleanOrigin}${path}`;
  const imageUrl = `${cleanOrigin}/api/public/card?domain=${encodeURIComponent(cleanDomain)}`;

  const companyName = result?.company.name?.trim() || cleanDomain;
  const level =
    result && !result.incomplete && result.score !== null ? cookedLevel(result.score) : null;

  const title =
    level && result
      ? `${companyName} (${cleanDomain}): ${result.score}/100 (${level.name}) — Boomer Index`
      : result
        ? `${companyName} (${cleanDomain}): Incomplete — Boomer Index`
        : `${cleanDomain} — Boomer Index Risk Report`;

  const description =
    level && result
      ? `${companyName} scores ${result.score}/100 (${level.name}) on Boomer Index under ${result.methodVersion ?? "v8"}.${result.autoCookedReason ? ` ${result.autoCookedReason}` : " Public signals across Security posture, Email & web hygiene, CVEs, Deployment, Reliability, and Agentic readiness."}`
      : result
        ? `Incomplete Boomer Index scorecard for ${companyName} (${cleanDomain}). Verified public metrics shown without inventing missing security data.`
        : `Public-signal security risk, DMARC/SPF hygiene, CVE fix speed, and sub-processor exposure scorecard for ${cleanDomain}.`;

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
    jsonLd,
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "article" },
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
