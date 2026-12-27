import { readScorecard } from "@/lib/public-score";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { describe, expect, it } from "vitest";
import { handleMcpJsonRpc, MCP_TOOLS, type McpServerDependencies } from "@/lib/mcp-server";
import type { BoomerResult } from "@/lib/scoring";
import { buildUnscoredBadgeSvg } from "@/lib/share-card";
import { evaluateStackAudit, parseStackAuditPolicy, parseStackDomains } from "@/lib/stack-audit";
import type { PublicSubprocessors } from "@/lib/subprocessors.server";
import {
  evaluateTrustPolicy,
  normalizePublicDomain,
  parseTrustPolicyParams,
} from "@/lib/trust-policy";

function makeSampleResult(overrides: Partial<BoomerResult> = {}): BoomerResult {
  return {
    company: { name: "Acme Cloud", domain: "acme.test", logo: null },
    industry: "Tech/Cloud",
    score: 28,
    incomplete: false,
    methodVersion: CURRENT_METHOD_VERSION,
    rankPool: { asOf: new Date().toISOString(), size: 101, methodVersion: CURRENT_METHOD_VERSION },
    researchedAt: "2026-12-09T18:00:00Z",
    cached: true,
    missingMetrics: [],
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 40,
        score: 18,
        noData: false,
        explanation: "Clean.",
        signals: [{ text: "SEC check clean", sourceUrl: "https://acme.test/security" }],
      },
    ],
    ...overrides,
  };
}

const cleanSubs: PublicSubprocessors = {
  status: "found",
  sourceUrl: "https://acme.test/subprocessors",
  fetchedAt: "2026-12-09T00:00:00Z",
  usedByCount: 4,
  totalPenaltyPoints: 0,
  summary: "Relies on 1 sub-processor; none breached.",
  vendors: [
    {
      name: "Cloudflare",
      linked: { domain: "cloudflare.com", name: "Cloudflare", score: 15, incomplete: false },
      recentBreach: false,
      kev: false,
    },
  ],
};

describe("scorecard supplier reads", () => {
  it("overlaps confirmed reads and never fetches suppliers for an unconfirmed input", async () => {
    const calls: string[] = [];
    const suppliers = async (key: string) => {
      calls.push(key);
      return cleanSubs;
    };
    const score = await readScorecard(
      "alias.test",
      async (domain, confirm) => {
        expect(domain).toBe("alias.test");
        confirm?.("acme.test");
        expect(calls).toEqual(["acme.test"]);
        return { ok: true, result: makeSampleResult() };
      },
      suppliers,
    );
    expect(score).toMatchObject({
      ok: true,
      data: { domain: "alias.test", canonicalDomain: "acme.test", subprocessors: cleanSubs },
    });
    const missing = await readScorecard(
      "unknown.test",
      async () => ({ ok: false, code: "not_found", message: "No match" }),
      suppliers,
    );
    expect(missing.ok).toBe(false);
    expect(calls).toEqual(["acme.test"]);
  });
  it("uses the returned company even across an alias refresh, tolerating an unavailable list", async () => {
    const calls: string[] = [];
    const current = await readScorecard(
      "alias.test",
      async (_, confirm) => {
        confirm?.("old.test");
        return { ok: true, result: makeSampleResult() };
      },
      async (key) => {
        calls.push(key);
        if (key === "acme.test") throw new Error("unavailable");
        return cleanSubs;
      },
    );
    expect(calls).toEqual(["old.test", "acme.test"]);
    expect(current).toMatchObject({
      ok: true,
      data: { canonicalDomain: "acme.test", subprocessors: null },
    });
  });
});
describe("trust policy and badge helpers", () => {
  it("normalizes and validates domains strictly", () => {
    expect(normalizePublicDomain("https://www.Stripe.com/docs")).toBe("stripe.com");
    expect(normalizePublicDomain("not a domain")).toBeNull();
    expect(normalizePublicDomain("localhost")).toBeNull();
  });

  it("evaluates maxScore, breached floor, incomplete scores, critical subprocessors, and evidence provenance", () => {
    const clean = evaluateTrustPolicy(makeSampleResult(), cleanSubs, parseTrustPolicyParams({}));
    expect(clean.pass).toBe(true);
    expect(clean.verdict).toBe("Plugged In");
    expect(clean.evidence).toMatchObject({
      confidence: "limited",
      scoredMetrics: 1,
      signalCount: 1,
      officialSignalCount: 0,
      officialSources: [],
    });

    const breached = evaluateTrustPolicy(
      makeSampleResult({ score: 85, autoCookedReason: "Confirmed breach in the last 5 years." }),
      cleanSubs,
      parseTrustPolicyParams({ maxScore: "90", blockBreached: "true" }),
    );
    expect(breached.pass).toBe(false);
    expect(breached.breached).toBe(true);
    expect(breached.reasons[0]).toContain("Confirmed breach");

    const criticalSub = evaluateTrustPolicy(
      makeSampleResult({ score: 35 }),
      {
        ...cleanSubs,
        vendors: [
          {
            name: "Leaky Vendor",
            linked: null,
            recentBreach: true,
            kev: false,
            hackSeverity: "critical",
            hackPoints: 14,
          },
        ],
      },
      parseTrustPolicyParams({ blockCriticalSubprocessor: "true" }),
    );
    expect(criticalSub.pass).toBe(false);
    expect(criticalSub.reasons[0]).toContain("Leaky Vendor");

    const incomplete = evaluateTrustPolicy(
      makeSampleResult({ score: null, incomplete: true }),
      null,
      parseTrustPolicyParams({ allowIncomplete: false }),
    );
    expect(incomplete.pass).toBe(false);
  });

  it("renders a safe SVG fallback badge for unscored domains", () => {
    const svg = buildUnscoredBadgeSvg("acme<test>.com");
    expect(svg).toContain("<svg");
    expect(svg).toContain("No score yet");
    expect(svg).not.toContain("<test>");
  });
});

describe("stateless Streamable HTTP MCP JSON-RPC handler", () => {
  const deps: McpServerDependencies = {
    analyzeCompanies: async () => {
      throw new Error("Unexpected analysis call");
    },
    getCompanyHistory: async () => {
      throw new Error("Unexpected history call");
    },
    readCachedLookup: async (domain) =>
      domain === "acme.test"
        ? { ok: true, result: makeSampleResult() }
        : { ok: false, code: "not_found", message: "Not scored yet" },
    readSubprocessors: async () => cleanSubs,
    readVendorBlastRadius: async (vendor) =>
      vendor === "cloudflare.com"
        ? {
            root: { domain: "cloudflare.com", name: "Cloudflare", score: 15, breached: false },
            totalAffected: 2,
            directCount: 2,
            transitiveCount: 0,
            maxHop: 1,
            hops: [],
            downstreamVendors: [],
            impactedCohorts: [],
          }
        : null,
    readVulnerabilityFeed: async () => ({
      items: [
        {
          companyName: "Breached Co",
          domain: "breached.test",
          logo: null,
          headline: "Disclosed breach",
          cveId: null,
          date: "2026-12-08",
          sourceUrl: "https://www.sec.gov/1",
          moreCount: 0,
          score: 92,
          industry: "Tech/Cloud",
          kind: "hack",
          sourceLabel: "SEC 8-K",
        },
      ],
      stats: { hacksLast7d: 1, hacksLast90d: 1, cvesLast90d: 0 },
      industries: ["Tech/Cloud"],
      lastUpdatedAt: "2026-12-09T00:00:00Z",
    }),
    runStackAudit: async (rawDomains, policyParams = {}) => {
      const domains = parseStackDomains(rawDomains);
      if (!domains.length) {
        return { ok: false, code: "invalid_domains", message: "Provide valid domains." };
      }
      const policy = parseStackAuditPolicy(policyParams);
      const audit = evaluateStackAudit(
        domains.map((domain) => ({
          domain,
          result: domain === "acme.test" ? makeSampleResult() : null,
          subprocessors: domain === "acme.test" ? cleanSubs : null,
        })),
        policy,
      );
      return { ok: true, audit };
    },
    runLiveHygieneAudit: async (rawDomain) => {
      const domain = normalizePublicDomain(rawDomain);
      if (!domain) {
        return {
          ok: false,
          code: "invalid_domain",
          message: "Enter a valid public domain, e.g. stripe.com.",
        };
      }
      return {
        ok: true,
        audit: {
          domain,
          cached: false,
          checkedAt: "2026-12-09T18:00:00Z",
          metric: {
            key: "hygiene",
            name: "Email & web hygiene",
            baseWeight: 15,
            usedWeight: 15,
            score: 10,
            noData: false,
            explanation: "Strict DMARC and SPF.",
            signals: [],
          },
          records: {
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
          },
          remediations: [],
        },
      };
    },
  };

  it("handles initialize, ping, notifications/initialized, and tools/list", async () => {
    expect(
      await handleMcpJsonRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, deps),
    ).toBeNull();
    expect(
      await handleMcpJsonRpc({ jsonrpc: "2.0", id: 1, method: "initialize" }, deps),
    ).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { serverInfo: { name: "boomer-index-mcp" } },
    });
    expect(await handleMcpJsonRpc({ jsonrpc: "2.0", id: 2, method: "ping" }, deps)).toEqual({
      jsonrpc: "2.0",
      id: 2,
      result: {},
    });
    const listRes = await handleMcpJsonRpc({ jsonrpc: "2.0", id: 3, method: "tools/list" }, deps);
    expect(listRes?.result).toEqual({ tools: MCP_TOOLS });
    expect(MCP_TOOLS[0].description).toContain("operations for 40%");
    expect(MCP_TOOLS[0].description).toContain("AI-native work counts for 60%");
    expect(MCP_TOOLS[0].description).toContain("Security is required");
    expect(MCP_TOOLS[0].description).toContain("8-metric");
    expect(MCP_TOOLS.map((t) => t.name)).toEqual([
      "lookup_company_score",
      "verify_domain_trust",
      "get_subprocessor_blast_radius",
      "list_daily_hacks",
      "audit_vendor_stack",
      "check_domain_hygiene",
      "analyze_companies",
      "get_company_history",
    ]);
  });

  it("executes the score and audit tools and handles invalid inputs / unknown methods", async () => {
    const scoreRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "lookup_company_score", arguments: { domain: "acme.test" } },
      },
      deps,
    );
    const parsedScore = JSON.parse(
      (scoreRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(parsedScore.result.score).toBe(28);
    expect(parsedScore.subprocessors.totalPenaltyPoints).toBe(0);
    expect(parsedScore.evidence.confidence).toBe("limited");
    expect(parsedScore.evidence.label).toBe("Limited public data");

    const verifyRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "verify_domain_trust",
          arguments: { domain: "acme.test", maxScore: 20 },
        },
      },
      deps,
    );
    const parsedVerify = JSON.parse(
      (verifyRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(parsedVerify.pass).toBe(false);

    const blastRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "get_subprocessor_blast_radius",
          arguments: { vendor: "cloudflare.com" },
        },
      },
      deps,
    );
    const parsedBlast = JSON.parse(
      (blastRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(parsedBlast.totalAffected).toBe(2);

    const hacksRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "list_daily_hacks", arguments: { limit: 5 } },
      },
      deps,
    );
    const parsedHacks = JSON.parse(
      (hacksRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(parsedHacks.items).toHaveLength(1);

    const auditRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 130,
        method: "tools/call",
        params: {
          name: "audit_vendor_stack",
          arguments: { domains: ["acme.test", "unknown.test"], maxScore: 40 },
        },
      },
      deps,
    );
    const parsedAudit = JSON.parse(
      (auditRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(parsedAudit.overallPass).toBe(true);
    expect(parsedAudit.scoredCount).toBe(1);
    expect(parsedAudit.unscoredCount).toBe(1);

    const hygieneRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 131,
        method: "tools/call",
        params: { name: "check_domain_hygiene", arguments: { domain: "acme.test" } },
      },
      deps,
    );
    const parsedHygiene = JSON.parse(
      (hygieneRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(parsedHygiene.passive).toBe(true);
    expect(parsedHygiene.domain).toBe("acme.test");
    expect(parsedHygiene.metric.score).toBe(10);

    const invalidHygiene = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 132,
        method: "tools/call",
        params: { name: "check_domain_hygiene", arguments: { domain: "localhost" } },
      },
      deps,
    );
    expect((invalidHygiene?.result as { isError?: boolean }).isError).toBe(true);

    const uncachedRes = await handleMcpJsonRpc(
      {
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: { name: "lookup_company_score", arguments: { domain: "unknown.test" } },
      },
      deps,
    );
    expect((uncachedRes?.result as { isError?: boolean }).isError).toBe(true);

    const unknownTool = await handleMcpJsonRpc(
      { jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "nope", arguments: {} } },
      deps,
    );
    expect(unknownTool?.error?.code).toBe(-32601);
  });
});
