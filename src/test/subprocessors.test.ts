import { afterEach, describe, expect, it, vi } from "vitest";
import {
  flagVendorFromResult,
  isNamedCompany,
  looksLikeSubprocessorUrl,
  normalizeVendor,
  parseSubprocessorHtml,
  parseSubprocessorMarkdown,
  summarizeSubprocessors,
  VENDOR_DOMAINS,
} from "../lib/subprocessors";
import type { BoomerResult } from "../lib/scoring";

// Parser fixtures model public documentation structures, not seeded/displayed company data.
const githubDocs = `<h1>GitHub Subprocessors</h1><table>
  <thead><tr><th>Name</th><th>Description</th><th>Location</th></tr></thead><tbody>
  <tr><td><a href="https://aws.amazon.com">Amazon Web Services, Inc.</a><sup>1</sup></td><td>Cloud hosting &amp; storage</td><td>United States</td></tr>
  <tr><td>Cloudflare, Inc.</td><td>Content delivery</td><td>United States</td></tr>
  <tr><td>Zendesk, Inc.</td><td>Customer support</td><td>United States</td></tr>
  </tbody></table>`;
const linearMarkdown = `# Linear sub-processors

- **Amazon Web Services, Inc.** — Infrastructure hosting
- [OpenAI](https://openai.com) — AI processing
- **Anthropic** — AI processing

## Affiliates
- Linear Operations
`;

const savedResult = (texts: string[], overrides: Partial<BoomerResult> = {}): BoomerResult => ({
  company: { name: "Vendor", domain: "vendor.example", logo: null }, industry: null,
  score: 41, incomplete: false, researchedAt: "2026-12-05T19:39:00Z", cached: true, missingMetrics: [],
  metrics: [{ key: "security", name: "Security posture", baseWeight: 60, usedWeight: 60, score: 40, noData: false,
    explanation: "", signals: texts.map((text) => ({ text, sourceUrl: "https://vendor.example/advisory" })) }],
  ...overrides,
});

afterEach(() => vi.unstubAllGlobals());

describe("vendor normalization and conservative links", () => {
  it("normalizes AWS legal names without changing AWS into a parent identity", () => {
    expect(normalizeVendor("Amazon Web Services, Inc.")).toBe("amazon web services");
    expect(normalizeVendor("AWS")).toBe("aws");
    expect(VENDOR_DOMAINS[normalizeVendor("Amazon Web Services, Inc.")]).toBe("amazon.com");
    expect(VENDOR_DOMAINS[normalizeVendor("AWS")]).toBe("amazon.com");
  });
  it.each(["inc", "llc", "ltd", "limited", "gmbh", "corp", "corporation", "co", "plc", "sa", "ag", "pty", "bv", "lp", "inc.", "pbc", "pte", "srl", "spa", "nv", "kk", "oy", "ab"])("strips the legal suffix %s", (suffix) => {
    expect(normalizeVendor(`Vendor, ${suffix}`)).toBe("vendor");
  });
  it("removes nested notes, DBA tails, punctuation and stacked suffixes", () => {
    expect(normalizeVendor("  New-Relic (US (hosting)) Pty. Ltd. d/b/a Another Brand ")).toBe("new relic");
    expect(normalizeVendor("Vendor S.A.")).toBe("vendor");
    expect(normalizeVendor("Acme dba Different Company")).toBe("acme");
    expect(normalizeVendor("M&uuml;ller GmbH")).toBe("müller");
    expect(normalizeVendor("Co-operative Software")).toBe("co operative software");
  });
  it("uses the saved Google domain and never guesses unknown or subsidiary mappings", () => {
    expect(VENDOR_DOMAINS["google cloud"]).toBe("google.com");
    expect(VENDOR_DOMAINS["google cloud platform"]).toBe("google.com");
    expect(VENDOR_DOMAINS["gcp"]).toBe("google.com");
    expect(VENDOR_DOMAINS["microsoft azure"]).toBe("microsoft.com");
    expect(normalizeVendor("Anthropic PBC")).toBe("anthropic");
    expect(VENDOR_DOMAINS[normalizeVendor("Elasticsearch N.V.")]).toBe("elastic.co");
    expect(VENDOR_DOMAINS["sendgrid"]).toBeUndefined();
    expect(VENDOR_DOMAINS["segment"]).toBeUndefined();
    expect(VENDOR_DOMAINS["unknown vendor"]).toBeUndefined();
  });
});

describe("pure sub-processor parsing", () => {
  it("finds Entity/Purpose/Location after a leading title row", () => {
    const html = `<table><tr><td>Our approved list</td></tr><tr><td>Entity</td><td>Purpose</td><td>Location</td></tr>
      <tr><td>Amazon Web Services, Inc.</td><td>Hosting</td><td>US</td></tr>
      <tr><td>Cloudflare</td><td>CDN</td><td>US</td></tr><tr><td>Stripe</td><td>Payments</td><td>Ireland</td></tr></table>`;
    expect(parseSubprocessorHtml(html).vendors).toEqual([
      { name: "Amazon Web Services, Inc.", key: "amazon web services", purpose: "Hosting", location: "US" },
      { name: "Cloudflare", key: "cloudflare", purpose: "CDN", location: "US" },
      { name: "Stripe", key: "stripe", purpose: "Payments", location: "Ireland" },
    ]);
  });
  it("handles the GitHub-style Name/Description/Location fixture and footnotes", () => {
    expect(parseSubprocessorHtml(githubDocs).vendors).toEqual([
      { name: "Amazon Web Services, Inc.", key: "amazon web services", purpose: "Cloud hosting & storage", location: "United States" },
      { name: "Cloudflare, Inc.", key: "cloudflare", purpose: "Content delivery", location: "United States" },
      { name: "Zendesk, Inc.", key: "zendesk", purpose: "Customer support", location: "United States" },
    ]);
  });
  it("parses markdown tables with reordered headers, links and footnotes", () => {
    expect(parseSubprocessorMarkdown(`| Country | Service Provider | Processing purpose |
| :--- | --- | ---: |
| US | **AWS** [1] | Hosting |
| Ireland | [Stripe](https://stripe.com) | Payments |
| US | Cloudflare[^note] | CDN |
`).vendors).toEqual([
      { name: "AWS", key: "aws", purpose: "Hosting", location: "US" },
      { name: "Stripe", key: "stripe", purpose: "Payments", location: "Ireland" },
      { name: "Cloudflare", key: "cloudflare", purpose: "CDN", location: "US" },
    ]);
  });
  it("parses a Linear-style bullet list only under its sub-processor heading", () => {
    expect(parseSubprocessorMarkdown(linearMarkdown).vendors).toEqual([
      { name: "Amazon Web Services, Inc.", key: "amazon web services", purpose: "Infrastructure hosting" },
      { name: "OpenAI", key: "openai", purpose: "AI processing" },
      { name: "Anthropic", key: "anthropic", purpose: "AI processing" },
    ]);
    expect(parseSubprocessorMarkdown("# Products\n- AWS\n- Stripe\n- Cloudflare").vendors).toEqual([]);
  });
  it("supports sub processor headings, setext headings, and HTML bullet fallback", () => {
    expect(parseSubprocessorMarkdown("Sub processor list\n------------------\n- AWS\n- Stripe\n- Cloudflare").vendors.map((v) => v.key)).toEqual(["aws", "stripe", "cloudflare"]);
    const html = `<nav><h2>Subprocessors</h2><ul><li>Navigation vendor</li></ul></nav>
      <h2>Sub-processors</h2><ul><li><b>AWS</b></li><li>Stripe</li><li>Cloudflare</li><li>Last updated December 2026</li><li>Subscribe to updates</li><li>Cookie consent preferences</li><li>Affiliates</li></ul>
      <h2>Affiliates</h2><ul><li>Other Company</li></ul>`;
    expect(parseSubprocessorHtml(html).vendors.map((v) => v.key)).toEqual(["aws", "stripe", "cloudflare"]);
    expect(parseSubprocessorHtml("<h2>Products</h2><ul><li>AWS</li><li>Stripe</li><li>Cloudflare</li></ul>").vendors).toEqual([]);
  });
  it("rejects fewer than three distinct vendors, even with duplicates", () => {
    expect(parseSubprocessorMarkdown("## Subprocessors\n- AWS\n- AWS Inc.\n- Stripe").vendors).toEqual([]);
    expect(parseSubprocessorHtml("<table><tr><th>Name</th></tr><tr><td>AWS</td></tr><tr><td>Stripe</td></tr></table>").vendors).toEqual([]);
    expect(parseSubprocessorHtml("").vendors).toEqual([]);
  });
  it("merges duplicate keys and keeps the first non-empty purpose and location", () => {
    const md = `| Entity | Purpose | Jurisdiction |
| --- | --- | --- |
| AWS, Inc. | N/A | US |
| AWS | Hosting | Ireland |
| AWS LLC | Other purpose | UK |
| Stripe | Payments | Ireland |
| Cloudflare | CDN | US |
| N/A | unknown | unknown |
| | Empty | US |
| ${"x".repeat(81)} | Too long | US |
| Entity | Purpose | Jurisdiction |`;
    expect(parseSubprocessorMarkdown(md).vendors).toEqual([
      { name: "AWS, Inc.", key: "aws", purpose: "Hosting", location: "US" },
      { name: "Stripe", key: "stripe", purpose: "Payments", location: "Ireland" },
      { name: "Cloudflare", key: "cloudflare", purpose: "CDN", location: "US" },
    ]);
  });
  it("decodes named/numeric entities, strips footnotes, and preserves line breaks", () => {
    expect(parseSubprocessorHtml(`<table><tr><th>Company</th><th>Description</th></tr>
      <tr><td>Amazon<br>Web Services</td><td>Hosting &#38; storage</td></tr>
      <tr><td>M&uuml;ller GmbH</td><td>R&#x26;D&nbsp;processing</td></tr>
      <tr><td>Cloudflare<sup>[2]</sup></td><td>CDN</td></tr></table>`).vendors).toEqual([
      { name: "Amazon Web Services", key: "amazon web services", purpose: "Hosting & storage" },
      { name: "Müller GmbH", key: "müller", purpose: "R&D processing" },
      { name: "Cloudflare", key: "cloudflare", purpose: "CDN" },
    ]);
  });
  it("ignores executable markup and fenced examples and performs no I/O", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No network permitted"); }));
    expect(parseSubprocessorMarkdown("```md\n## Subprocessors\n- AWS\n- Stripe\n- Cloudflare\n```").vendors).toEqual([]);
    expect(parseSubprocessorHtml(`<script>${githubDocs}</script>`).vendors).toEqual([]);
    expect(parseSubprocessorHtml(githubDocs).vendors).toHaveLength(3);
    expect(parseSubprocessorMarkdown(linearMarkdown).vendors).toHaveLength(3);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("discovered sub-processor URL filtering", () => {
  it.each([
    "https://linear.app/legal/subprocessors", "https://trust.linear.app/sub-processors",
    "https://subprocessor-list.linear.app/", "https://linear.app/legal/data-processors",
    "https://linear.safebase.io/subprocessors", "https://safebase.io/subprocessor-list",
    "https://app.drata.com/trust/linear/subprocessors", "http://linear.app/subprocessor-list",
    "https://linear.app/legal/sub%2Dprocessors", "https://LINEAR.APP/subprocessors",
  ])("accepts an explicit list URL on an allowed host: %s", (url) => {
    expect(looksLikeSubprocessorUrl(url, "linear.app")).toBe(true);
  });
  it.each([
    "https://linear.app/privacy", "https://trust.linear.app/", "https://linear.safebase.io/",
    "https://evil.com/subprocessors", "https://linear.app.evil.com/subprocessors",
    "https://fakelinear.app/subprocessors", "https://eviltrust.com/subprocessors",
    "https://app.drata.com/other?section=subprocessors", "https://linear.app/#subprocessors",
    "https://linear.app@evil.com/subprocessors", "javascript:subprocessors", "not a url",
    "https://linear.app/legal/%ZZsubprocessors", "https://linear.app/subprocessorship",
    "https://linear.trust.vendor.com/sub-processor-list", "https://trustcenter.vendor.com/subprocessors",
    "https://app.drata.com/trust/linear?section=subprocessors", "https://linear.app/legal?section=subprocessors",
    "https://linear.safebase.io.evil.com/subprocessors", "https://fakesafebase.io/subprocessors",
  ])("rejects missing keywords or unrelated hosts: %s", (url) => {
    expect(looksLikeSubprocessorUrl(url, "linear.app")).toBe(false);
  });
});

describe("display-only summaries", () => {
  it("matches the specified total, breach count and rounded scored-only average", () => {
    const vendors = Array.from({ length: 34 }, (_, i) => ({ name: `Vendor ${i}`, score: i < 12 ? 41 : null, recentBreach: i < 3, kev: false }));
    expect(summarizeSubprocessors(vendors)).toBe("Relies on 34 sub-processors; 3 had breaches in the last 24 months; average vendor score 41 (across 12 scored vendors)");
  });
  it("uses singular sub-processor and distinguishes a checked zero from unknown", () => {
    expect(summarizeSubprocessors([{ name: "AWS", score: 0, recentBreach: false, kev: false }])).toBe("Relies on 1 sub-processor; none of the 1 scored vendor had breaches in the last 24 months; average vendor score 0 (across 1 scored vendors)");
    expect(summarizeSubprocessors([{ name: "Unknown", score: null, recentBreach: false, kev: false }])).toBe("Relies on 1 sub-processor");
    expect(summarizeSubprocessors([])).toBe("Relies on 0 sub-processors");
  });
  it("omits the average without scores and never treats KEV alone as checked breach history", () => {
    expect(summarizeSubprocessors([{ name: "Vendor", score: null, recentBreach: true, kev: false }])).toBe("Relies on 1 sub-processor; 1 had breaches in the last 24 months");
    expect(summarizeSubprocessors([{ name: "Vendor", score: null, recentBreach: false, kev: true }])).toBe("Relies on 1 sub-processor");
    expect(summarizeSubprocessors([{ name: "Vendor", score: NaN, recentBreach: false, kev: false }])).toBe("Relies on 1 sub-processor");
    expect(summarizeSubprocessors([{ name: "Vendor", score: Infinity, recentBreach: false, kev: false }])).not.toContain("NaN");
  });
  it("limits a zero-breach statement to scored vendors and averages only those scores", () => {
    expect(summarizeSubprocessors([
      { name: "Scored A", score: 40, recentBreach: false, kev: false },
      { name: "Unknown", score: null, recentBreach: false, kev: false },
      { name: "Scored B", score: 43, recentBreach: false, kev: false },
      { name: "KEV only", score: null, recentBreach: false, kev: true },
    ])).toBe("Relies on 4 sub-processors; none of the 2 scored vendors had breaches in the last 24 months; average vendor score 42 (across 2 scored vendors)");
  });
});

describe("saved vendor result flags", () => {
  const now = Date.UTC(2026, 11, 5);
  it.each([
    "Disclosed incident (2026-11-01): public disclosure",
    "News: Vendor reports a breach (2026-11-01)",
    "SEC filing 8-K (2026-11-01): Item 1.05 material cybersecurity incident",
  ])("flags dated Security posture incident evidence: %s", (text) => {
    expect(flagVendorFromResult(savedResult([text]), now)).toEqual({ score: 41, recentBreach: true });
  });
  it("includes the 730-day boundary, excludes older and future dates", () => {
    const boundary = new Date(now - 730 * 86_400_000).toISOString().slice(0, 10);
    const older = new Date(now - 731 * 86_400_000).toISOString().slice(0, 10);
    expect(flagVendorFromResult(savedResult([`Disclosed incident (${boundary}): incident`]), now).recentBreach).toBe(true);
    expect(flagVendorFromResult(savedResult([`Disclosed incident (${older}): incident`]), now).recentBreach).toBe(false);
    expect(flagVendorFromResult(savedResult(["News: incident (2026-12-06)"]), now).recentBreach).toBe(false);
  });
  it("does not flag undated, invalid, non-incident or non-security signals", () => {
    expect(flagVendorFromResult(savedResult(["Disclosed incident: undated", "News: incident (2026-02-30)", "Disclosed incident (2026-??-??): unknown", "Has trust page (2026-11-01)"]), now).recentBreach).toBe(false);
    const result = savedResult([]);
    result.metrics.push({ key: "reliability", name: "Reliability", baseWeight: 10, usedWeight: 10, score: 30, noData: false, explanation: "", signals: [{ text: "News: outage (2026-11-01)", sourceUrl: "https://vendor.example/status" }] });
    expect(flagVendorFromResult(result, now).recentBreach).toBe(false);
  });
  it("only returns complete finite scores and never mutates results or does I/O", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No network permitted"); }));
    expect(flagVendorFromResult(null, now)).toEqual({ score: null, recentBreach: false });
    expect(flagVendorFromResult(savedResult([], { incomplete: true }), now).score).toBeNull();
    expect(flagVendorFromResult(savedResult([], { score: NaN }), now).score).toBeNull();
    expect(flagVendorFromResult(savedResult([], { score: 0 }), now).score).toBe(0);
    const result = savedResult(["News: breach (2026-11-01)"]);
    const before = JSON.stringify(result);
    flagVendorFromResult(result, now);
    expect(JSON.stringify(result)).toBe(before);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("isNamedCompany & parse/ingest placeholder filtering", () => {
  it("drops generic placeholders and unnamed descriptors while keeping real company names", () => {
    expect(isNamedCompany("AI Service Provider")).toBe(false);
    expect(isNamedCompany("Cloud Provider")).toBe(false);
    expect(isNamedCompany("Service Provider")).toBe(false);
    expect(isNamedCompany("Third party")).toBe(false);
    expect(isNamedCompany("Vendor")).toBe(false);
    expect(isNamedCompany("Partner")).toBe(false);
    expect(isNamedCompany("N/A")).toBe(false);
    expect(isNamedCompany("TBD")).toBe(false);
    expect(isNamedCompany("custom analytics provider")).toBe(false);
    expect(isNamedCompany("   ")).toBe(false);

    expect(isNamedCompany("Amazon Web Services, Inc.")).toBe(true);
    expect(isNamedCompany("Cloudflare")).toBe(true);
    expect(isNamedCompany("OpenAI")).toBe(true);
    expect(isNamedCompany("Vendor 01")).toBe(true);
    expect(isNamedCompany("V1")).toBe(true);
  });

  it("excludes unnamed sub-processor rows when parsing HTML tables and Markdown lists", () => {
    const html = `<h1>Subprocessors</h1><table>
      <thead><tr><th>Name</th><th>Purpose</th></tr></thead><tbody>
      <tr><td>AI Service Provider</td><td>Inference</td></tr>
      <tr><td>Cloud Provider</td><td>Hosting</td></tr>
      <tr><td>Anthropic</td><td>AI models</td></tr>
      <tr><td>Cloudflare</td><td>CDN</td></tr>
      <tr><td>Stripe</td><td>Payments</td></tr>
      </tbody></table>`;
    expect(parseSubprocessorHtml(html).vendors.map((v) => v.name)).toEqual([
      "Anthropic",
      "Cloudflare",
      "Stripe",
    ]);

    const md = `# Sub-processors\n\n- **Service Provider** — Support\n- **N/A** — None\n- **Cloudflare** — CDN\n- **Anthropic** — AI models\n- **Stripe** — Payments\n`;
    expect(parseSubprocessorMarkdown(md).vendors.map((v) => v.name)).toEqual([
      "Cloudflare",
      "Anthropic",
      "Stripe",
    ]);
  });
});