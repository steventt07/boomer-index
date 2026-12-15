import { describe, expect, it } from "vitest";
import {
  buildCompanyDirectory,
  extractHibpBreachDate,
  feedOriginLabel,
  formatHibpHeadline,
  isConfirmedHackHeadline,
  isHackNewerThanLookup,
  reportRevision,
  parseHibpBreaches,
  parseSecDailyFilings,
  parseSecurityRssFeed,
  resolveDailyHackCompany,
} from "@/lib/daily-hacks";

const NOW = Date.parse("2026-12-08T18:00:00Z");

describe("company directory & headline attribution", () => {
  const dir = buildCompanyDirectory([{ domain: "customcorp.io", name: "CustomCorp Inc." }]);

  it("matches Fortune 500, AI labs, YC, and dynamic lookup companies while enforcing case safety", () => {
    expect(
      resolveDailyHackCompany("DoorDash confirms data breach exposing customer phone numbers", dir),
    ).toEqual({
      domain: "doordash.com",
      companyName: "DoorDash",
    });
    expect(
      resolveDailyHackCompany("OpenAI confirms internal forum hacked in security incident", dir),
    ).toEqual({
      domain: "openai.com",
      companyName: "OpenAI",
    });
    expect(resolveDailyHackCompany("CustomCorp suffers ransomware attack", dir)).toEqual({
      domain: "customcorp.io",
      companyName: "CustomCorp Inc.",
    });
    expect(resolveDailyHackCompany("IBM hit by cyberattack exposing partner portal", dir)).toEqual({
      domain: "ibm.com",
      companyName: "IBM",
    });
    // Lowercase acronym or prose words must not falsely match
    expect(
      resolveDailyHackCompany("Hackers target ibm legacy servers in lab test", dir),
    ).toBeNull();
    expect(
      resolveDailyHackCompany("Power ups ransomware extortion hits unknown factory", dir),
    ).toBeNull();
  });

  it("rejects ambiguous single-word English collisions while allowing full multi-word names", () => {
    expect(
      resolveDailyHackCompany("Hackers target healthcare clinic in ransomware breach", dir),
    ).toBeNull();
    expect(
      resolveDailyHackCompany("Security researchers discover massive credential leak", dir),
    ).toBeNull();
    expect(
      resolveDailyHackCompany("Major telecom carrier breached by extortion gang", dir),
    ).toBeNull();
    expect(
      resolveDailyHackCompany("Massive data breach strikes enterprise cloud host", dir),
    ).toBeNull();

    expect(
      resolveDailyHackCompany("Scale AI confirms data breach affecting contractor portal", dir),
    ).toEqual({
      domain: "scale.com",
      companyName: "Scale AI",
    });
  });

  it("rejects vendor patch advisories and availability outages", () => {
    expect(
      isConfirmedHackHeadline("Microsoft patches critical zero-day vulnerability in Exchange"),
    ).toBe(false);
    expect(isConfirmedHackHeadline("Cisco warns of high-severity flaw in IOS XE")).toBe(false);
    expect(isConfirmedHackHeadline("Amazon AWS suffers major service outage and downtime")).toBe(
      false,
    );
    expect(isConfirmedHackHeadline("Cisco confirms data breach after extortion attack")).toBe(true);
    // Rejects third-party blame where named company only investigates or uses the vendor
    expect(
      resolveDailyHackCompany("Apple cyber team probes Tata Electronics data breach", dir),
    ).toBeNull();
  });
});

describe("parseHibpBreaches", () => {
  it("keeps verified non-spam breaches inside 5-year/90-day windows and formats deterministic URLs", () => {
    const parsed = parseHibpBreaches(
      [
        {
          Name: "DoorDash2026",
          Title: "DoorDash (2026)",
          Domain: "www.doordash.com",
          BreachDate: "2026-10-22",
          AddedDate: "2026-12-07T06:46:10Z",
          PwnCount: 273905108,
          DataClasses: ["Email addresses", "Phone numbers", "Names"],
          IsVerified: true,
          IsFabricated: false,
          IsSpamList: false,
          IsMalware: false,
          IsStealerLog: false,
          IsRetired: false,
        },
        {
          Name: "UnverifiedStealer",
          Domain: "acme.test",
          BreachDate: "2026-11-01",
          AddedDate: "2026-12-05T00:00:00Z",
          PwnCount: 1000,
          IsVerified: true,
          IsStealerLog: true,
        },
        {
          Name: "AncientBreach",
          Domain: "old.test",
          BreachDate: "2018-01-01",
          AddedDate: "2026-12-05T00:00:00Z",
          PwnCount: 5000,
          IsVerified: true,
        },
      ],
      NOW,
      { breachWindowYears: 5, addedWindowDays: 90 },
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      name: "DoorDash2026",
      domain: "doordash.com",
      breachDate: "2026-10-22",
      addedDate: "2026-12-07",
      sourceUrl: "https://haveibeenpwned.com/PwnedWebsites#DoorDash2026",
    });

    const headline = formatHibpHeadline(parsed[0]!);
    expect(headline).toBe(
      "Verified data breach (273.9M accounts exposed; breached 2026-10-22; Email addresses, Phone numbers, Names)",
    );
    expect(extractHibpBreachDate(headline)).toBe("2026-10-22");
  });
});

describe("parseSecDailyFilings", () => {
  const dir = buildCompanyDirectory();

  it("extracts 8-K Item 1.05 filings, ignores 8-K/A & non-1.05, and resolves domain via SEC CIKs or name", () => {
    const filings = parseSecDailyFilings(
      {
        hits: {
          hits: [
            {
              _id: "0000318154-26-000119:amgn-20261205.htm",
              _source: {
                ciks: ["0000318154"],
                display_names: ["AMGEN INC  (AMGN)  (CIK 0000318154)"],
                form: "8-K",
                items: ["1.05"],
                file_date: "2026-12-06",
                adsh: "0000318154-26-000119",
              },
            },
            {
              _id: "0001023731-26-000084:eght-20261201.htm",
              _source: {
                ciks: ["0001023731"],
                display_names: ["8X8 INC /DE/  (EGHT)  (CIK 0001023731)"],
                form: "8-K",
                items: ["1.05", "9.01"],
                file_date: "2026-12-01",
                adsh: "0001023731-26-000084",
              },
            },
            {
              _id: "0000318154-26-000120:amend.htm",
              _source: {
                ciks: ["0000318154"],
                display_names: ["AMGEN INC"],
                form: "8-K/A",
                items: ["1.05"],
                file_date: "2026-12-07",
                adsh: "0000318154-26-000120",
              },
            },
          ],
        },
      },
      dir,
      NOW,
      90,
    );

    expect(filings).toHaveLength(2);
    expect(filings[0]).toEqual({
      companyName: "Amgen",
      domain: "amgen.com",
      headline: "SEC Form 8-K (Item 1.05): Material cybersecurity incident disclosed",
      publishedOn: "2026-12-06",
      sourceUrl:
        "https://www.sec.gov/Archives/edgar/data/318154/000031815426000119/amgn-20261205.htm",
      origin: "sec_8k",
    });
    expect(filings[1]).toMatchObject({
      companyName: "8X8 INC /DE/",
      domain: null,
      origin: "sec_8k",
    });
  });
});

describe("parseSecurityRssFeed & freshness helpers", () => {
  const dir = buildCompanyDirectory([{ domain: "okta.com", name: "Okta" }]);

  it("extracts attributed hack items from RSS & Atom feeds within window", () => {
    const rss = `<rss><channel>
      <item>
        <title>Okta confirms data breach: hackers steal support tokens</title>
        <link>https://www.bleepingcomputer.com/news/security/okta-breach/</link>
        <pubDate>Mon, 07 Dec 2026 12:00:00 +0000</pubDate>
      </item>
      <item>
        <title>Microsoft patches 50 flaws on Patch Tuesday</title>
        <link>https://www.bleepingcomputer.com/news/microsoft/patch-tuesday/</link>
        <pubDate>Mon, 07 Dec 2026 10:00:00 +0000</pubDate>
      </item>
      <item>
        <title>Adobe confirms old 2025 breach</title>
        <link>https://www.bleepingcomputer.com/news/security/old-story/</link>
        <pubDate>Mon, 01 Oct 2026 10:00:00 +0000</pubDate>
      </item>
    </channel></rss>`;

    const items = parseSecurityRssFeed(rss, "rss:bleepingcomputer", dir, NOW, 30);
    expect(items).toEqual([
      {
        companyName: "Okta",
        domain: "okta.com",
        headline: "Okta confirms data breach: hackers steal support tokens",
        publishedOn: "2026-12-07",
        sourceUrl: "https://www.bleepingcomputer.com/news/security/okta-breach/",
        origin: "rss:bleepingcomputer",
      },
    ]);

    const atom = `<feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>Adobe &amp; Cloud Portal hit by ransomware gang</title>
        <link rel="alternate" href="https://krebsonsecurity.com/2026/12/adobe-ransomware/" />
        <published>2026-12-06T12:00:00Z</published>
      </entry>
    </feed>`;
    expect(parseSecurityRssFeed(atom, "rss:krebs", dir, NOW, 30)).toEqual([
      {
        companyName: "Adobe",
        domain: "adobe.com",
        headline: "Adobe & Cloud Portal hit by ransomware gang",
        publishedOn: "2026-12-06",
        sourceUrl: "https://krebsonsecurity.com/2026/12/adobe-ransomware/",
        origin: "rss:krebs",
      },
    ]);
  });

  it("refreshes on content revisions regardless of the prior score and resolves origin labels", () => {
    const row = { published_on: "2026-12-08", source_url: "https://news.test/a", headline: "One" };
    const at = "2026-12-08T01:00:00Z";
    const seen = [reportRevision(row)];
    expect(isHackNewerThanLookup(row, at, [])).toBe(true);
    expect(isHackNewerThanLookup(row, at, seen)).toBe(false);
    expect(isHackNewerThanLookup({ ...row, headline: "Correction" }, at, seen)).toBe(true);
    expect(isHackNewerThanLookup({ ...row, source_url: "https://news.test/b" }, at, seen)).toBe(
      true,
    );
    expect(isHackNewerThanLookup({ ...row, published_on: "2026-12-07" }, at, [])).toBe(false);
    expect(feedOriginLabel("hibp", null)).toEqual({ label: "HIBP Verified", kind: "hack" });
    expect(feedOriginLabel("sec_8k", null)).toEqual({ label: "SEC 8-K", kind: "hack" });
    expect(feedOriginLabel("rss:bleepingcomputer", null)).toEqual({
      label: "BleepingComputer",
      kind: "hack",
    });
    expect(feedOriginLabel("IOS XE", "CVE-2026-1")).toEqual({ label: "CISA KEV", kind: "cve" });
  });
});
