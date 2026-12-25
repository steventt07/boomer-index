import { companyPagePath } from "./company-seo";
import type { PublicFeedData, PublicFeedRow } from "./feeds";
import { ALL_INDUSTRIES } from "./industry-stats";
import { escapeXml } from "./share-card";

function toRfc2822(dateIso: string): string {
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(dateIso.trim())
    ? `${dateIso.trim()}T12:00:00Z`
    : dateIso.trim();
  const parsed = Date.parse(normalized);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toUTCString();
  }
  return new Date(0).toUTCString();
}

function toIsoTimestamp(dateIso: string): string {
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(dateIso.trim())
    ? `${dateIso.trim()}T12:00:00Z`
    : dateIso.trim();
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date(0).toISOString();
}

function itemTitle(row: PublicFeedRow): string {
  const kind = row.kind ?? (row.cveId ? "cve" : "hack");
  const prefix =
    kind === "cve" && row.cveId
      ? `[CVE ${row.cveId}] ${row.companyName}`
      : `[${row.sourceLabel ?? "Hack Alert"}] ${row.companyName}`;
  return `${prefix}: ${row.headline}`;
}

function itemBoomerUrl(row: PublicFeedRow, cleanOrigin: string): string {
  if (row.domain) {
    return `${cleanOrigin}${companyPagePath(row.domain)}`;
  }
  return `${cleanOrigin}/#feed`;
}

function itemGuid(row: PublicFeedRow): string {
  const key = `${row.domain ?? row.companyName}|${row.date}|${row.cveId ?? row.sourceUrl}|${row.headline}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `boomer-${(hash >>> 0).toString(16)}`;
}

export function buildDailyHacksRssXml(
  feed: PublicFeedData,
  origin = "https://boomerindex.com",
  industry?: string,
): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const cleanIndustry =
    industry && industry.trim() && industry !== ALL_INDUSTRIES ? industry.trim() : undefined;
  const selfUrl = cleanIndustry
    ? `${cleanOrigin}/api/public/feed.xml?industry=${encodeURIComponent(cleanIndustry)}`
    : `${cleanOrigin}/api/public/feed.xml`;
  const title = cleanIndustry
    ? `Boomer Index Daily Hacks — ${cleanIndustry}`
    : "Boomer Index Daily Hacks & Exploited CVEs";
  const lastBuild = toRfc2822(
    feed.lastUpdatedAt ?? feed.items[0]?.date ?? new Date().toISOString(),
  );

  const itemsXml = feed.items
    .slice(0, 100)
    .map((row) => {
      const link = row.sourceUrl;
      const reportLink = itemBoomerUrl(row, cleanOrigin);
      const tags = [
        row.kind === "cve" || row.cveId ? "Exploited CVE" : "Security Breach",
        row.sourceLabel,
        row.industry,
      ].filter((t): t is string => Boolean(t && t.trim()));

      const scoreText =
        typeof row.score === "number"
          ? ` Now ${row.score}% cooked on the Boomer Index (0% is best).`
          : "";
      const summary = `${row.companyName} (${row.domain ?? "unmatched"}) — ${row.headline}.${scoreText} View Boomer Index report: ${reportLink}`;

      return `    <item>
      <title>${escapeXml(itemTitle(row))}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="false">${escapeXml(itemGuid(row))}</guid>
      <pubDate>${escapeXml(toRfc2822(row.date))}</pubDate>
      <description>${escapeXml(summary)}</description>
${tags.map((tag) => `      <category>${escapeXml(tag)}</category>`).join("\n")}
    </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(title)}</title>
    <link>${escapeXml(`${cleanOrigin}/#feed`)}</link>
    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />
    <description>${escapeXml("Verified security breaches, SEC Form 8-K Item 1.05 filings, Have I Been Pwned alerts, and CISA KEV advisories tracked by Boomer Index.")}</description>
    <language>en-us</language>
    <lastBuildDate>${escapeXml(lastBuild)}</lastBuildDate>
    <ttl>15</ttl>
${itemsXml}
  </channel>
</rss>`;
}

export function buildDailyHacksJsonFeed(
  feed: PublicFeedData,
  origin = "https://boomerindex.com",
  industry?: string,
) {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const cleanIndustry =
    industry && industry.trim() && industry !== ALL_INDUSTRIES ? industry.trim() : undefined;
  const feedUrl = cleanIndustry
    ? `${cleanOrigin}/api/public/feed.json?industry=${encodeURIComponent(cleanIndustry)}`
    : `${cleanOrigin}/api/public/feed.json`;

  return {
    version: "https://jsonfeed.org/version/1.1",
    title: cleanIndustry
      ? `Boomer Index Daily Hacks — ${cleanIndustry}`
      : "Boomer Index Daily Hacks & Exploited CVEs",
    home_page_url: `${cleanOrigin}/#feed`,
    feed_url: feedUrl,
    description:
      "Verified security breaches, SEC Form 8-K Item 1.05 filings, Have I Been Pwned alerts, and CISA KEV advisories.",
    items: feed.items.slice(0, 100).map((row) => {
      const tags = [
        row.kind === "cve" || row.cveId ? "cve" : "breach",
        row.sourceLabel,
        row.industry,
      ].filter((t): t is string => Boolean(t && t.trim()));

      return {
        id: itemGuid(row),
        url: itemBoomerUrl(row, cleanOrigin),
        external_url: row.sourceUrl,
        title: itemTitle(row),
        summary: row.headline,
        date_published: toIsoTimestamp(row.date),
        tags,
        _boomer_index: {
          domain: row.domain,
          company_name: row.companyName,
          score: row.score,
          cve_id: row.cveId,
          source_label: row.sourceLabel ?? null,
        },
      };
    }),
  };
}
