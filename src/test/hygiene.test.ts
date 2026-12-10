import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractDohCaaAnswers,
  extractDohTxtAnswers,
  parseCloudflarePostQuantumTls,
  parseDmarcRecord,
  parsePageSpeedPerformance,
  parseSecurityTxt,
  parseSpfRecord,
  type HygieneOfficialRecords,
} from "@/lib/hygiene";
import { clearLiveHygieneCacheForTest, fetchHygieneRecords } from "@/lib/hygiene.server";
import { buildScore, evidenceSummary, scoreHygiene } from "@/lib/scoring";
import { signalSourceTag } from "@/lib/signal-tags";

afterEach(() => {
  clearLiveHygieneCacheForTest();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DNS-over-HTTPS hygiene parsers", () => {
  it("parses NOERROR/NXDOMAIN TXT records, handles multi-chunk strings, and rejects non-DoH mocks", () => {
    expect(extractDohTxtAnswers({ data: [] })).toEqual({ ok: false, records: [], ad: false });
    expect(extractDohTxtAnswers({ Status: 2, AD: false })).toEqual({
      ok: false,
      records: [],
      ad: false,
    });
    expect(extractDohTxtAnswers({ Status: 3, AD: true })).toEqual({
      ok: true,
      records: [],
      ad: true,
    });
    expect(
      extractDohTxtAnswers({
        Status: 0,
        AD: true,
        Answer: [
          { type: 16, data: '"v=spf1 " "include:_spf.google.com -all"' },
          { type: 1, data: "1.2.3.4" },
        ],
      }),
    ).toEqual({
      ok: true,
      records: ["v=spf1 include:_spf.google.com -all"],
      ad: true,
    });
  });

  it("extracts presentation and RFC 3597 hex CAA records and rejects invalid payloads", () => {
    expect(extractDohCaaAnswers({ data: [] })).toEqual({
      ok: false,
      records: [],
      issuers: [],
      ad: false,
    });
    // RFC 3597 hex encoding for `0 issue "letsencrypt.org"` (flag 00, tagLen 05, "issue", "letsencrypt.org")
    const tagAndVal = "issue" + "letsencrypt.org";
    const hexBody =
      "0005" + [...tagAndVal].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    const lenBytes = 2 + tagAndVal.length;
    const res = extractDohCaaAnswers({
      Status: 0,
      AD: false,
      Answer: [
        { type: 257, data: '0 issue "digicert.com"' },
        { type: 257, data: `0 issuewild ";"` },
        { type: 257, data: `\\# ${lenBytes} ${hexBody}` },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.records).toHaveLength(3);
    expect(res.issuers).toEqual(["digicert.com", "letsencrypt.org"]);
  });

  it("classifies DMARC policies, SPF policies (including RFC 7208 redirect=), and security.txt states", () => {
    expect(parseDmarcRecord(["v=DMARC1; p=reject; rua=mailto:sec@acme.test"]).policy).toBe(
      "reject",
    );
    expect(parseDmarcRecord(["v=DMARC1; p=quarantine"]).policy).toBe("quarantine");
    expect(parseDmarcRecord(["v=DMARC1; p=none"]).policy).toBe("none");
    expect(parseDmarcRecord(["unrelated"]).policy).toBe("missing");

    expect(parseSpfRecord(["v=spf1 -all"]).policy).toBe("strict");
    expect(parseSpfRecord(["v=spf1 include:_spf.example ~all"]).policy).toBe("soft");
    expect(parseSpfRecord(["v=spf1 redirect=_spf.example.com"]).policy).toBe("soft");
    expect(parseSpfRecord(["v=spf1 +all"]).policy).toBe("permissive");
    expect(parseSpfRecord(["v=spf1"]).policy).toBe("permissive");
    expect(parseSpfRecord([]).policy).toBe("missing");

    const now = new Date("2026-12-01T00:00:00Z");
    expect(
      parseSecurityTxt(
        "Contact: https://acme.test/security\nExpires: 2028-01-01T00:00:00Z\nCanonical: https://acme.test/.well-known/security.txt",
        now,
      ),
    ).toMatchObject({ status: "valid", hasContact: true, hasCanonical: true });

    expect(
      parseSecurityTxt("Contact: mailto:sec@acme.test\nExpires: 2025-01-01T00:00:00Z", now).status,
    ).toBe("expired");
    expect(parseSecurityTxt("Contact: mailto:sec@acme.test", now).status).toBe("incomplete");
    expect(parseSecurityTxt("<!doctype html><html><body>Not found</body></html>", now).status).toBe(
      "missing",
    );
  });
});

describe("fetchHygieneRecords & scoreHygiene", () => {
  it("falls back from Cloudflare DoH to Google DoH, treats 404 security.txt as missing, and ignores JSON mocks", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
        return new Response("upstream error", { status: 503 });
      }
      if (url.startsWith("https://dns.google/resolve") && url.includes("_dmarc.acme.test")) {
        return Response.json({
          Status: 0,
          AD: true,
          Answer: [{ type: 16, data: '"v=DMARC1; p=reject"' }],
        });
      }
      if (url.startsWith("https://dns.google/resolve") && url.includes("type=TXT")) {
        return Response.json({
          Status: 0,
          AD: true,
          Answer: [{ type: 16, data: '"v=spf1 -all"' }],
        });
      }
      if (url.startsWith("https://dns.google/resolve") && url.includes("type=CAA")) {
        return Response.json({
          Status: 0,
          AD: true,
          Answer: [{ type: 257, data: '0 issue "letsencrypt.org"' }],
        });
      }
      if (url.endsWith("/.well-known/security.txt")) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const records = await fetchHygieneRecords("acme.test", new Date("2026-12-01T00:00:00Z"));
    expect(records.dmarc?.policy).toBe("reject");
    expect(records.spf?.policy).toBe("strict");
    expect(records.caa?.issuers).toEqual(["letsencrypt.org"]);
    expect(records.dnssec).toBe(true);
    expect(records.securityTxt?.status).toBe("missing");

    // Test JSON mock safety (existing test harnesses return `{ data: [] }`) and network failures
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: [] }, { status: 200 })),
    );
    const mocked = await fetchHygieneRecords("acme.test");
    expect(mocked).toEqual({ dmarc: null, spf: null, caa: null, dnssec: null, securityTxt: null });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("Network down");
      }),
    );
    const offline = await fetchHygieneRecords("acme.test");
    expect(offline).toEqual({ dmarc: null, spf: null, caa: null, dnssec: null, securityTxt: null });
  });

  it("scores perfect (0), worst (100), partial scaling, and all-null noData with DNS/security.txt tags", () => {
    const perfect: HygieneOfficialRecords = {
      dmarc: { policy: "reject", raw: "v=DMARC1; p=reject" },
      spf: { policy: "strict", raw: "v=spf1 -all" },
      caa: { count: 1, issuers: ["letsencrypt.org"] },
      dnssec: true,
      securityTxt: {
        status: "valid",
        expiresAt: "2028-01-01T00:00:00.000Z",
        hasContact: true,
        hasCanonical: true,
      },
    };
    const mPerfect = scoreHygiene(perfect, "acme.test");
    expect(mPerfect.noData).toBe(false);
    expect(mPerfect.score).toBe(0);
    expect(mPerfect.breakdown).toHaveLength(5);
    expect(signalSourceTag(mPerfect.signals[0]!)).toEqual({ label: "DNS", official: true });
    expect(signalSourceTag(mPerfect.signals[2]!)).toEqual({
      label: "security.txt",
      official: true,
    });

    const worst: HygieneOfficialRecords = {
      dmarc: { policy: "missing", raw: null },
      spf: { policy: "missing", raw: null },
      caa: { count: 0, issuers: [] },
      dnssec: false,
      securityTxt: { status: "missing", expiresAt: null, hasContact: false, hasCanonical: false },
    };
    expect(scoreHygiene(worst, "acme.test").score).toBe(100);

    // Partial: only DMARC p=none (25/35) observed -> normalized Math.round((25/35)*100) = 71
    const partial = scoreHygiene(
      {
        dmarc: { policy: "none", raw: "v=DMARC1; p=none" },
        spf: null,
        caa: null,
        dnssec: null,
        securityTxt: null,
      },
      "acme.test",
    );
    expect(partial.score).toBe(71);

    const noDataMetric = scoreHygiene(null, "acme.test");
    expect(noDataMetric.noData).toBe(true);
    expect(noDataMetric.score).toBeNull();

    const full = buildScore(
      {
        security_program: {
          trust_page_url: "https://acme.test/security",
          sources: ["https://acme.test/security"],
        },
      },
      [],
      Date.UTC(2026, 11, 5),
      { hygiene: perfect },
      "Acme",
      "acme.test",
    );
    const ev = evidenceSummary({
      company: { name: "Acme", domain: "acme.test", logo: null },
      industry: null,
      ...full,
      researchedAt: "2026-12-05T00:00:00Z",
      cached: false,
    });
    expect(ev.officialSources).toContain("DNS");
    expect(ev.officialSources).toContain("security.txt");
  });

  it("parses Cloudflare Radar post-quantum TLS and mobile PageSpeed Insights payloads cleanly", async () => {
    expect(parseCloudflarePostQuantumTls({ data: [] }, "acme.test")).toBeNull();
    expect(
      parseCloudflarePostQuantumTls(
        { success: true, result: { supported: true, kex: "X25519MLKEM768" } },
        "acme.test",
      ),
    ).toEqual({
      supported: true,
      kex: "X25519MLKEM768",
      sourceUrl: "https://radar.cloudflare.com/post-quantum",
    });

    expect(parsePageSpeedPerformance({ data: [] }, "acme.test")).toBeNull();
    expect(
      parsePageSpeedPerformance(
        {
          lighthouseResult: {
            categories: { performance: { score: 0.9 } },
            audits: {
              "largest-contentful-paint": { numericValue: 1850 },
              "interaction-to-next-paint": { numericValue: 120 },
              "cumulative-layout-shift": { numericValue: 0.02 },
            },
          },
        },
        "acme.test",
      ),
    ).toEqual({
      performanceScore: 90,
      lcpMs: 1850,
      inpMs: 120,
      cls: 0.02,
      sourceUrl: "https://pagespeed.web.dev/analysis?url=https%3A%2F%2Facme.test",
    });

    const withEcosystem = scoreHygiene(
      {
        dmarc: { policy: "reject", raw: "v=DMARC1; p=reject" },
        spf: null,
        caa: null,
        dnssec: null,
        securityTxt: null,
        postQuantumTls: {
          supported: true,
          kex: "X25519MLKEM768",
          sourceUrl: "https://radar.cloudflare.com/post-quantum",
        },
        webPerformance: {
          performanceScore: 50,
          lcpMs: 3200,
          inpMs: 240,
          cls: 0.15,
          sourceUrl: "https://pagespeed.web.dev/analysis?url=https%3A%2F%2Facme.test",
        },
      },
      "acme.test",
    );
    // DMARC (0/35) + PQ TLS (0/10) + Web speed (5/10) = 5/55 -> normalized 9
    expect(withEcosystem.score).toBe(9);
    expect(withEcosystem.breakdown?.map((b) => b.label)).toEqual([
      "DMARC",
      "Post-quantum TLS",
      "Web speed",
    ]);
    expect(signalSourceTag(withEcosystem.signals[1]!)).toEqual({
      label: "Cloudflare Radar",
      official: true,
    });
    expect(signalSourceTag(withEcosystem.signals[2]!)).toEqual({
      label: "PageSpeed",
      official: true,
    });

    // External audits stay skipped when env keys are unset
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
    vi.stubEnv("GOOGLE_PAGESPEED_API_KEY", "");
    const fetchMock = vi.fn(async () => Response.json({ Status: 3 }, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const records = await fetchHygieneRecords("acme.test", new Date(), {
      includeExternalAudits: true,
    });
    expect(records.postQuantumTls).toBeUndefined();
    expect(records.webPerformance).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
