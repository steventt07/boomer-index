import { CURRENT_METHOD_VERSION } from "@/lib/history";
import { describe, expect, it } from "vitest";
import type { BoomerResult } from "@/lib/scoring";
import {
  evaluateStackAudit,
  MAX_STACK_DOMAINS,
  parseStackAuditPolicy,
  parseStackDomains,
} from "@/lib/stack-audit";
import type { PublicSubprocessors } from "@/lib/subprocessors.server";
import {
  formatGateStepSummary,
  parseGateConfig,
  runBoomerGate,
} from "../../scripts/boomer-gate.mjs";

function makeResult(domain: string, score: number, breached = false): BoomerResult {
  return {
    company: { name: domain.split(".")[0]!.toUpperCase(), domain, logo: null },
    industry: "Tech/Cloud",
    score,
    incomplete: false,
    methodVersion: CURRENT_METHOD_VERSION,
    rankPool: { asOf: new Date().toISOString(), size: 101, methodVersion: CURRENT_METHOD_VERSION },
    researchedAt: "2026-12-09T18:00:00Z",
    cached: true,
    missingMetrics: [],
    ...(breached ? { autoCookedReason: "Confirmed recent breach in the last 5 years." } : {}),
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 100,
        score,
        noData: false,
        explanation: "",
        signals: [],
        ...(breached ? { breachFloor: true } : {}),
      },
    ],
  };
}

function makeSubs(
  vendors: Array<{
    name: string;
    domain?: string;
    breached?: boolean;
    severity?: "critical" | "high";
  }>,
): PublicSubprocessors {
  return {
    status: "found",
    sourceUrl: "https://example.com/subprocessors",
    fetchedAt: "2026-12-09T00:00:00Z",
    usedByCount: 1,
    totalPenaltyPoints: vendors.some((v) => v.breached) ? 14 : 0,
    summary: "ok",
    vendors: vendors.map((v) => ({
      name: v.name,
      linked: v.domain ? { domain: v.domain, name: v.name, score: 20, incomplete: false } : null,
      recentBreach: Boolean(v.breached),
      kev: false,
      ...(v.severity ? { hackSeverity: v.severity, hackPoints: 14 } : {}),
    })),
  };
}

describe("batch stack auditor", () => {
  it("parses, normalizes, deduplicates, and caps stack domains at MAX_STACK_DOMAINS", () => {
    const raw = [
      "https://www.Stripe.com/pricing",
      "stripe.com",
      "CLOUDFLARE.COM",
      "not-a-domain",
      "openai.com\nvercel.com; supabase.com",
    ].join(", ");
    expect(parseStackDomains(raw)).toEqual([
      "stripe.com",
      "cloudflare.com",
      "openai.com",
      "vercel.com",
      "supabase.com",
    ]);

    const many = Array.from({ length: 40 }, (_, i) => `vendor${i}.com`);
    expect(parseStackDomains(many)).toHaveLength(MAX_STACK_DOMAINS);
  });

  it("evaluates vendor stack policy, detects shared sub-processor concentration, and builds markdown", () => {
    const policy = parseStackAuditPolicy({
      maxScore: 60,
      blockBreached: true,
      blockCriticalSubprocessor: true,
      failOnUnscored: false,
    });

    const audit = evaluateStackAudit(
      [
        {
          domain: "stripe.com",
          result: makeResult("stripe.com", 14, false),
          subprocessors: makeSubs([
            { name: "Cloudflare", domain: "cloudflare.com" },
            { name: "Amazon Web Services" },
          ]),
        },
        {
          domain: "okta.com",
          result: makeResult("okta.com", 88, true),
          subprocessors: makeSubs([
            { name: "Cloudflare", domain: "cloudflare.com" },
            { name: "LeakySub", breached: true, severity: "critical" },
          ]),
        },
        {
          domain: "newco.test",
          result: null,
          subprocessors: null,
        },
      ],
      policy,
      "https://boomerindex.com",
      "2026-12-09T18:00:00Z",
    );

    expect(audit.requestedCount).toBe(3);
    expect(audit.scoredCount).toBe(2);
    expect(audit.unscoredCount).toBe(1);
    expect(audit.passCount).toBe(2); // stripe.com + soft-passing unscored newco.test
    expect(audit.failCount).toBe(1); // okta.com
    expect(audit.breachedCount).toBe(1);
    expect(audit.overallPass).toBe(false);
    expect(audit.stackScore).toBe(51);
    expect(audit.worstScore).toBe(88);
    expect(audit.worstDomain).toBe("okta.com");

    expect(audit.sharedSubprocessors.map((s) => s.key)).toEqual(["leakysub", "cloudflare.com"]);
    expect(audit.sharedSubprocessors[1]).toMatchObject({
      count: 2,
      usedBy: ["okta.com", "stripe.com"],
    });
    expect(audit.markdownReport).toContain("Boomer Index Stack Audit (FAIL)");
    expect(audit.markdownReport).toContain("Shared Sub-Processor Concentration");
  });
});

describe("GitHub Action CLI gate (scripts/boomer-gate.mjs)", () => {
  it("parses env/CLI config, writes step summaries & outputs, and returns exact exit codes", async () => {
    const config = parseGateConfig(
      {
        INPUT_DOMAINS: "stripe.com, okta.com",
        INPUT_MAX_SCORE: "55",
        INPUT_BLOCK_BREACHED: "true",
        GITHUB_STEP_SUMMARY: "/tmp/summary.md",
        GITHUB_OUTPUT: "/tmp/output.txt",
      },
      [],
    );
    expect(config.domains).toEqual(["stripe.com", "okta.com"]);
    expect(config.maxScore).toBe(55);
    expect(config.blockBreached).toBe(true);
    const defaults = parseGateConfig({ INPUT_DOMAINS: "test.example" }, []);
    expect(defaults).toMatchObject({
      blockBreached: false,
      blockActiveCritical: true,
      maxScore: 60,
    });
    expect(parseStackAuditPolicy({})).toMatchObject({
      blockBreached: false,
      blockActiveCritical: true,
      maxScore: 60,
      allowIncomplete: false,
    });
    const unacknowledged = await runBoomerGate({
      config: defaults,
      fetchImpl: async () => Response.json({ ok: true, overallPass: true }),
      errorLog: () => undefined,
    });
    expect(unacknowledged.exitCode).toBe(1);

    const writtenSummaries: string[] = [];
    const writtenOutputs: string[] = [];
    const logs: string[] = [];

    const asOf = new Date().toISOString();
    const evidence = {
      scored: true,
      unavailable: false,
      incomplete: false,
      breached: false,
      incidentLevel: "none",
      scoreBasis: "percentile",
      methodVersion: "fixture",
      rankPool: { size: 100, methodVersion: "fixture", asOf },
    };
    const passRun = await runBoomerGate({
      config,
      fetchImpl: async () =>
        Response.json({
          ok: true,
          generatedAt: asOf,
          policy: {
            allowIncomplete: false,
            blockActiveCritical: true,
            blockBreached: true,
            maxScore: 55,
          },
          overallPass: true,
          requestedCount: 2,
          passCount: 2,
          stackScore: 18,
          worstScore: 22,
          breachedCount: 0,
          vendors: [
            { ...evidence, domain: "stripe.com", score: 14, pass: true, reasons: [] },
            { ...evidence, domain: "okta.com", score: 22, pass: true, reasons: [] },
          ],
          markdownReport: "### Boomer Index Stack Audit (PASS)",
        }),
      writeSummary: (_file: string, text: string) => writtenSummaries.push(text),
      writeOutput: (_file: string, text: string) => writtenOutputs.push(text),
      log: (msg: string) => logs.push(msg),
      errorLog: () => undefined,
    });

    expect(passRun.exitCode).toBe(0);
    expect(writtenSummaries[0]).toBe(
      formatGateStepSummary({ markdownReport: "### Boomer Index Stack Audit (PASS)" }),
    );
    expect(writtenOutputs[0]).toContain("pass=true\n");
    expect(writtenOutputs[0]).toContain("stack-score=18\n");

    const failRun = await runBoomerGate({
      config,
      fetchImpl: async () =>
        Response.json({
          ok: true,
          generatedAt: asOf,
          policy: {
            allowIncomplete: false,
            blockActiveCritical: true,
            blockBreached: true,
            maxScore: 55,
          },
          overallPass: false,
          requestedCount: 2,
          passCount: 1,
          stackScore: 51,
          worstScore: 88,
          breachedCount: 1,
          vendors: [
            { ...evidence, domain: "stripe.com", score: 14, pass: true, reasons: [] },
            { domain: "okta.com", score: 88, pass: false, reasons: ["Exceeds maxScore"] },
          ],
          markdownReport: "### FAIL",
        }),
      writeSummary: () => undefined,
      writeOutput: (_file: string, text: string) => writtenOutputs.push(text),
      log: () => undefined,
      errorLog: () => undefined,
    });
    expect(failRun.exitCode).toBe(1);
    expect(writtenOutputs[1]).toContain("failed-domains=okta.com");

    const networkErrRun = await runBoomerGate({
      config,
      fetchImpl: async () => {
        throw new Error("timeout");
      },
      errorLog: () => undefined,
    });
    expect(networkErrRun.exitCode).toBe(1);

    // Manifest file extraction merges package.json + .env.example keys without reading secret values
    const sentBodies: string[] = [];
    const manifestRun = await runBoomerGate({
      config: parseGateConfig(
        {
          INPUT_MANIFEST_FILES: "package.json, .env.example",
          INPUT_MAX_SCORE: "60",
        },
        [],
      ),
      readFile: (file: string) =>
        file === "package.json"
          ? JSON.stringify({ dependencies: { "@supabase/supabase-js": "^2.0.0" } })
          : "STRIPE_SECRET_KEY=sk_test_ignored\nANTHROPIC_API_KEY=sk-ant-ignored\n",
      fetchImpl: async (_url, init) => {
        sentBodies.push(String(init?.body ?? ""));
        return Response.json({
          ok: true,
          generatedAt: asOf,
          policy: { allowIncomplete: false, blockActiveCritical: true, maxScore: 60 },
          overallPass: true,
          requestedCount: 3,
          passCount: 3,
          stackScore: 19,
          worstScore: 24,
          breachedCount: 0,
          vendors: ["supabase.com", "stripe.com", "anthropic.com"].map((domain) => ({
            ...evidence,
            score: 19,
            domain,
            pass: true,
            reasons: [],
          })),
          markdownReport: "### PASS",
        });
      },
      log: () => undefined,
      errorLog: () => undefined,
    });
    expect(manifestRun.exitCode).toBe(0);
    expect(JSON.parse(sentBodies[0]!).domains).toEqual([
      "supabase.com",
      "stripe.com",
      "anthropic.com",
    ]);
    expect(sentBodies[0]).not.toContain("sk_test_ignored");
  });
});
