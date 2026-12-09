import { describe, expect, it } from "vitest";
import type { PublicFeedData } from "@/lib/feeds";
import { buildDailyHacksJsonFeed, buildDailyHacksRssXml } from "@/lib/public-feeds";

const sampleFeed: PublicFeedData = {
  items: [
    {
      companyName: 'Acme & "Sons"',
      domain: "acme.test",
      logo: null,
      headline: "Confirmed breach <500k records>",
      cveId: null,
      date: "2026-12-08",
      sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#Acme",
      moreCount: 0,
      score: 91,
      industry: "Tech/Cloud",
      kind: "hack",
      sourceLabel: "HIBP Verified",
    },
    {
      companyName: "VendorCo",
      domain: "vendor.test",
      logo: null,
      headline: "Added to CISA KEV",
      cveId: "CVE-2026-9999",
      date: "2026-12-07",
      sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2026-9999",
      moreCount: 1,
      score: 62,
      industry: "Tech/Cloud",
      kind: "cve",
      sourceLabel: "CISA KEV",
    },
  ],
  industries: ["Tech/Cloud"],
  lastUpdatedAt: "2026-12-09T00:00:00Z",
  stats: { hacksLast7d: 1, hacksLast90d: 1, cvesLast90d: 1 },
};

describe("public syndicated RSS & JSON feeds", () => {
  it("generates valid escaped RSS 2.0 XML with Atom self-link and industry param", () => {
    const xml = buildDailyHacksRssXml(sampleFeed, "https://boomerindex.com", "Tech/Cloud");
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<rss version="2.0"');
    expect(xml).toContain("https://boomerindex.com/api/public/feed.xml?industry=Tech%2FCloud");
    expect(xml).toContain("Acme &amp; &quot;Sons&quot;");
    expect(xml).toContain("Confirmed breach &lt;500k records&gt;");
    expect(xml).toContain("https://boomerindex.com/company/acme.test");
    expect(xml).toContain("<pubDate>");
    expect(xml).toContain("<category>Exploited CVE</category>");
  });

  it("generates JSON Feed v1.1 with RFC3339 timestamps and Boomer Index metadata", () => {
    const feed = buildDailyHacksJsonFeed(sampleFeed, "https://boomerindex.com");
    expect(feed.version).toBe("https://jsonfeed.org/version/1.1");
    expect(feed.feed_url).toBe("https://boomerindex.com/api/public/feed.json");
    expect(feed.items).toHaveLength(2);
    expect(feed.items[0]).toMatchObject({
      url: "https://boomerindex.com/company/acme.test",
      external_url: "https://haveibeenpwned.com/PwnedWebsites#Acme",
      date_published: "2026-12-08T12:00:00.000Z",
    });
    expect(feed.items[1]?._boomer_index.cve_id).toBe("CVE-2026-9999");
  });
});
