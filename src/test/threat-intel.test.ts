import { describe, expect, it } from "vitest";
import { buildCompanyDirectory, feedOriginLabel } from "@/lib/daily-hacks";
import { parseCveNowFeed, parseZeroWireRss } from "@/lib/threat-intel";

const NOW = Date.parse("2026-12-10T16:30:00Z");

describe("Zero Wire & cve.now threat intelligence parsers", () => {
  const directory = buildCompanyDirectory([
    { domain: "f5.com", name: "F5" },
    { domain: "citrix.com", name: "Citrix" },
    { domain: "fortinet.com", name: "Fortinet" },
    { domain: "paloaltonetworks.com", name: "Palo Alto Networks" },
    { domain: "microsoft.com", name: "Microsoft" },
  ]);

  it("parses Cloudflare Radar Zero Wire RSS conservatively, caps CVEs per item, and skips generic OSS", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <item>
      <title>F5 BIG-IP APM flaw exploited for unauthenticated code execution</title>
      <link>https://radar.cloudflare.com/zero-wire/f5-big-ip-apm-vdi-rce</link>
      <pubDate>Wed, 09 Dec 2026 00:00:00 GMT</pubDate>
      <description>CISA added CVE-2026-145717 to KEV.</description>
    </item>
    <item>
      <title>iis2bleed: HTTP.sys over-read leaks IIS web.config</title>
      <link>https://radar.cloudflare.com/zero-wire/iis2bleed-http-sys-over-read</link>
      <pubDate>Wed, 09 Dec 2026 00:00:00 GMT</pubDate>
      <description>Tracks CVE-2026-145705 on Windows Server.</description>
    </item>
    <item>
      <title>phpAfterShell and six other PHP critical flaws</title>
      <link>https://radar.cloudflare.com/zero-wire/phpaftershell</link>
      <pubDate>Thu, 19 Nov 2026 00:00:00 GMT</pubDate>
      <description>CVE-2026-126714, CVE-2026-129289, CVE-2026-115560, CVE-2026-129481 in upstream PHP.</description>
    </item>
    <item>
      <title>nginx2root: remote code execution in nginx HTTP/2</title>
      <link>https://radar.cloudflare.com/zero-wire/nginx2root</link>
      <pubDate>Wed, 18 Nov 2026 00:00:00 GMT</pubDate>
      <description>Affects CVE-2026-123007 in open-source nginx.</description>
    </item>
    <item>
      <title>WordPress 7.1.5 Template Part flaw</title>
      <link>https://radar.cloudflare.com/zero-wire/wp-7-1-5</link>
      <pubDate>Wed, 18 Nov 2026 00:00:00 GMT</pubDate>
      <description>No CVE identifier assigned.</description>
    </item>
    <item>
      <title>Fortinet multi-CVE cap test</title>
      <link>https://radar.cloudflare.com/zero-wire/fortinet-multi</link>
      <pubDate>Tue, 08 Dec 2026 00:00:00 GMT</pubDate>
      <description>CVE-2026-1001, CVE-2026-1002, CVE-2026-1003, CVE-2026-1004 in FortiOS.</description>
    </item>
  </channel>
</rss>`;

    const items = parseZeroWireRss(xml, directory, NOW, 90);
    expect(items.map((item) => [item.cveId, item.domain, item.product])).toEqual([
      ["CVE-2026-145717", "f5.com", "BIG-IP"],
      ["CVE-2026-145705", "microsoft.com", "IIS"],
      ["CVE-2026-1001", "fortinet.com", "FortiOS"],
      ["CVE-2026-1002", "fortinet.com", "FortiOS"],
      ["CVE-2026-1003", "fortinet.com", "FortiOS"],
    ]);
    expect(items.every((item) => item.origin === "zero-wire")).toBe(true);
  });

  it("parses cve.now JSON Feed 1.1 payloads, strips CVE prefix, and resolves known vendors", () => {
    const payload = {
      version: "https://jsonfeed.org/version/1.1",
      items: [
        {
          id: "CVE-2026-147577#2026-12-10T15:11:00.084Z",
          url: "https://cve.now/CVE-2026-147577",
          title:
            "CVE-2026-147577: Fortinet auth bypass enables code execution via HTTP requests (Update: added to CISA KEV)",
          content_text:
            "An improper authentication flaw in Fortinet FortiAnalyzer and FortiManager.",
          date_modified: "2026-12-10T15:11:00.084Z",
          _cve_now: { id: "CVE-2026-147577", kind: "update" },
        },
        {
          id: "CVE-2026-136858#2026-12-10T15:11:00.084Z",
          url: "https://cve.now/CVE-2026-136858",
          title: "CVE-2026-136858: JetBrains TeamCity authentication bypass in agent registration",
          date_modified: "2026-12-10T15:11:00.084Z",
          _cve_now: { id: "CVE-2026-136858", kind: "update" },
        },
        {
          id: "CVE-2026-99999#2026-12-10T15:11:00.084Z",
          url: "https://cve.now/CVE-2026-99999",
          title: "CVE-2026-99999: Unrelated UnknownLibrary memory leak",
          date_modified: "2026-12-10T15:11:00.084Z",
          _cve_now: { id: "CVE-2026-99999", kind: "new" },
        },
      ],
    };

    const items = parseCveNowFeed(payload, directory, NOW, 90);
    expect(items).toEqual([
      {
        companyName: "Fortinet",
        domain: "fortinet.com",
        headline:
          "Fortinet auth bypass enables code execution via HTTP requests (Update: added to CISA KEV)",
        cveId: "CVE-2026-147577",
        product: "FortiAnalyzer",
        publishedOn: "2026-12-10",
        sourceUrl: "https://cve.now/CVE-2026-147577",
        origin: "cve-now",
      },
      {
        companyName: "JetBrains",
        domain: "jetbrains.com",
        headline: "JetBrains TeamCity authentication bypass in agent registration",
        cveId: "CVE-2026-136858",
        product: "TeamCity",
        publishedOn: "2026-12-10",
        sourceUrl: "https://cve.now/CVE-2026-136858",
        origin: "cve-now",
      },
    ]);
  });

  it("labels Zero Wire and cve.now CVE origins accurately while keeping CISA KEV default", () => {
    expect(
      feedOriginLabel(
        "BIG-IP",
        "CVE-2026-145717",
        "https://radar.cloudflare.com/zero-wire/f5-big-ip-apm-vdi-rce",
      ),
    ).toEqual({ label: "Cloudflare Zero Wire", kind: "cve" });
    expect(
      feedOriginLabel("TeamCity", "CVE-2026-136858", "https://cve.now/CVE-2026-136858"),
    ).toEqual({ label: "cve.now", kind: "cve" });
    expect(
      feedOriginLabel("PAN-OS", "CVE-2026-0342", "https://nvd.nist.gov/vuln/detail/CVE-2026-0342"),
    ).toEqual({ label: "CISA KEV", kind: "cve" });
  });
});
