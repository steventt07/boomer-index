import { describe, expect, it } from "vitest";
import { buildScore, cadenceScore, filterNews, scoreAgentic, scoreSecurity, scoreVulnerabilities } from "@/lib/scoring";

const NOW = Date.UTC(2026, 11, 3);
const src = "https://example.com/a";

describe("Boomer Index scoring", () => {
  it("security without data makes the result incomplete", () => {
    const r = buildScore({ agentic: { public_api: true, openapi_docs: null, mcp_server: null, sources: [src] } }, [], NOW);
    expect(r.score).toBeNull();
    expect(r.incomplete).toBe(true);
  });

  it("security: base 40, +15/breach, +5 recent, −10 per program item", () => {
    const m = scoreSecurity(
      {
        breaches: [{ date: "2026-01-01", summary: "x", source: src }],
        security_program: { bug_bounty_or_vdp: true, trust_page_url: "https://t.example.com", certifications: ["SOC 2 Type II"], sources: [src] },
      },
      [],
      NOW,
    );
    expect(m.score).toBe(40 + 15 + 5 - 30);
  });

  it("drops breaches without a source URL", () => {
    const m = scoreSecurity({ breaches: [{ date: "2025", summary: "x", source: "" }] }, [], NOW);
    expect(m.noData).toBe(true);
  });

  it("missing non-security weights are redistributed; security stays 60%", () => {
    const r = buildScore(
      {
        breaches: [{ date: "2022-01-01", summary: "x", source: src }],
        agentic: { public_api: true, openapi_docs: true, mcp_server: true, sources: [src] },
      },
      [],
      NOW,
    );
    const sec = r.metrics.find((m) => m.key === "security")!;
    const ag = r.metrics.find((m) => m.key === "agentic")!;
    expect(sec.usedWeight).toBe(60);
    expect(ag.usedWeight).toBe(40);
    expect(r.score).toBe(Math.round(0.6 * 55 + 0.4 * 0));
  });

  it("all non-security missing → score equals security score", () => {
    const r = buildScore({ breaches: [{ date: "2022-01-01", summary: "x", source: src }] }, [], NOW);
    expect(r.score).toBe(55);
  });

  it("vulnerabilities: share unpatched, +20 if avg fix > 90 days, old CVEs ignored", () => {
    const m = scoreVulnerabilities(
      {
        vulnerabilities: [
          { id: "CVE-2025-1", patched: true, days_to_fix: 100, source: src },
          { id: "CVE-2025-2", patched: false, source: src },
          { id: "CVE-2019-3", patched: false, source: src },
        ],
      },
      NOW,
    );
    expect(m.score).toBe(70);
  });

  it("agentic formula", () => {
    expect(scoreAgentic({ agentic: { public_api: true, openapi_docs: false, mcp_server: null, sources: [src] } }).score).toBe(65);
  });

  it("cadence mapping", () => {
    expect(cadenceScore("Weekly releases")).toBe(20);
    expect(cadenceScore("bi-weekly")).toBe(30);
    expect(cadenceScore("Quarterly")).toBe(65);
    expect(cadenceScore("whenever")).toBeNull();
  });

  it("news needs company name and a breach word", () => {
    const kept = filterNews(
      [
        { title: "Okta hacked again", url: "https://n.example.com/1" },
        { title: "Okta launches product", url: "https://n.example.com/2" },
        { title: "Big data breach elsewhere", url: "https://n.example.com/3" },
      ],
      "Okta",
    );
    expect(kept.map((a) => a.url)).toEqual(["https://n.example.com/1"]);
  });
});
