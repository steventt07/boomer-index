// Offline checks for policy, billing safeguards and provenance.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runLookup } from "@/lib/boomer.server";
import { snapshotMethod, CURRENT_METHOD_VERSION as methodVersion } from "@/lib/history";
import { applyRankToResult, computeRankPool } from "@/lib/ranking";
import type { BoomerResult } from "@/lib/scoring";
import { summaryFingerprint } from "@/lib/security-summary";
import { KeyedTtlCache, SHARE_LOAD_MS } from "@/lib/server-cache";
import { runStackAudit } from "@/lib/stack-audit.server";
import { extractVendorsFromManifest } from "@/lib/stack-extractor";
import { evaluateTrustPolicy, parseTrustPolicyParams } from "@/lib/trust-policy";
import {
  extractDomainsFromManifestText,
  parseGateConfig,
  runBoomerGate,
} from "../../scripts/boomer-gate.mjs";

const fixture = vi.hoisted(() => ({
  failed: "",
  scores: new Map<string, BoomerResult>(),
  provider: vi.fn(async () => new Response("test stop", { status: 429 })),
}));
vi.mock("@/lib/leaderboard.server", () => ({
  readCachedLookupsBatch: async () => {
    if (fixture.failed === "scores") throw Error("scores unavailable");
    return fixture.scores;
  },
}));
vi.mock("@/lib/subprocessors.server", () => ({
  readSubprocessorsBatch: async () => {
    if (fixture.failed === "suppliers") throw Error("suppliers unavailable");
    return new Map();
  },
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      const failed = (stage: string) =>
        fixture.failed === stage ? { message: "simulated database error" } : null;
      const chain = {
        select: () => chain,
        eq: () => chain,
        gte: () => chain,
        ilike: () => chain,
        limit: () => chain,
        order: () => chain,
        maybeSingle: async () => ({ data: null, error: failed("cache") }),
        insert: async () => ({ error: failed("insert") }),
        then: (resolve: (value: unknown) => unknown) =>
          resolve({
            count: table === "lookup_log" && fixture.failed !== "count" ? 0 : null,
            error: failed("count"),
          }),
      };
      return chain;
    },
  },
}));

beforeEach(() => {
  fixture.failed = "";
  fixture.scores.clear();
  fixture.provider.mockClear();
  vi.stubGlobal("fetch", fixture.provider);
  vi.stubEnv("CONTEXT_DEV_API_KEY", "offline-fixture");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "offline-database-fixture");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const domain = "vendor.test";
function result(score: number): BoomerResult {
  return {
    company: { domain, name: "Test Vendor", logo: null },
    industry: null,
    score,
    rawScore: score,
    incomplete: false,
    cached: true,
    methodVersion,
    researchedAt: "2026-12-22T12:00:00Z",
    metrics: [],
    missingMetrics: [],
  };
}

describe("Decision integrity", () => {
  it("allows a genuine miss when the caller chooses the soft policy", async () => {
    const out = await runStackAudit([domain], { failOnUnscored: false });
    expect(out.ok && out.audit.overallPass).toBe(true);
  });
  it("does not return a pass after a failed score query", async () => {
    fixture.failed = "scores";
    const out = await runStackAudit([domain]);
    expect(out.ok && out.audit.overallPass).toBe(false);
  });
  it("does not return a pass when a required supplier check failed", async () => {
    fixture.failed = "suppliers";
    fixture.scores.set(domain, {
      ...result(19),
      rankPool: { asOf: new Date().toISOString(), size: 100, methodVersion },
    });
    const out = await runStackAudit([domain], {
      blockCriticalSubprocessor: true,
      failOnUnscored: true,
    });
    expect(out.ok && out.audit.overallPass).toBe(false);
  });
  it("cannot turn a ranked rejection into an approval when the pool disappears", () => {
    const rows = [10, 20, 45].map((score, i) => ({
      domain: i === 2 ? domain : "other" + i + ".test",
      score,
      rawScore: score,
      incomplete: false,
      methodVersion,
    }));
    const policy = parseTrustPolicyParams({ maxScore: 60 });
    const live = applyRankToResult(result(45), computeRankPool(rows));
    expect(evaluateTrustPolicy(live, null, policy).pass).toBe(false);
    const offline = applyRankToResult(result(45), null);
    expect(evaluateTrustPolicy(offline, null, policy).pass).toBe(false);
  });
});

describe("Detect every declared vendor", () => {
  it.each([
    [
      "requirements.txt",
      "openai==1.0.0\nstripe==8.0.0\nsentry-sdk==1.0.0",
      ["openai.com", "stripe.com", "sentry.io"],
    ],
    [
      "pyproject.toml",
      '[project]\ndependencies = ["openai","stripe"]',
      ["openai.com", "stripe.com"],
    ],
  ] as const)("finds the expected domains in both parsers for %s", (file, body, domains) => {
    expect(extractVendorsFromManifest(body, file).domains).toEqual(
      expect.arrayContaining([...domains]),
    );
    expect(extractDomainsFromManifestText(body, file)).toEqual(
      expect.arrayContaining([...domains]),
    );
  });
  it("does not parse a value as a host when an env file uses spaces", () => {
    expect(
      extractVendorsFromManifest("FAKE_KEY = https://example.test/abc", ".env").domains,
    ).toEqual([]);
  });
  it("returns a nonzero exit code when a chosen manifest could not be read", async () => {
    const out = await runBoomerGate({
      config: {
        ...parseGateConfig({}, []),
        domains: [domain],
        manifestFiles: ["missing.txt"],
      },
      readFile: () => {
        throw Error("missing fixture");
      },
      fetchImpl: async () =>
        Response.json({
          ok: true,
          overallPass: true,
          policy: { blockActiveCritical: true },
          requestedCount: 1,
          passCount: 1,
          vendors: [{ domain, pass: true }],
        }),
      errorLog: () => {},
      log: () => {},
    });
    expect(out.exitCode).not.toBe(0);
  });
});

describe("Paid visitor work", () => {
  it("reaches the provider stub for an allowed uncached request", async () => {
    const out = await runLookup(domain, "192.0.2.1");
    expect(fixture.provider).toHaveBeenCalledTimes(1);
    expect(!out.ok && out.code).toBe("provider_quota");
  });
  it.each(["cache", "count", "insert"])(
    "stops before provider contact on a %s failure",
    async (stage) => {
      fixture.failed = stage;
      await runLookup(domain, "192.0.2.1");
      expect(fixture.provider).not.toHaveBeenCalled();
    },
  );
});

describe("Provenance and freshness", () => {
  it("preserves the original version on the first snapshot", () => {
    expect(snapshotMethod(null, 42, "v9-ecosystem-signals").methodVersion).toBe(
      "v9-ecosystem-signals",
    );
  });
  it("does not mark ordinary movement as a methodology change", () => {
    expect(snapshotMethod({ score: 43, methodVersion }, 42, methodVersion).restated).toBe(false);
  });
  it("invalidates the summary after the text at the same URL changes", () => {
    const fp = (text: string) =>
      summaryFingerprint([
        {
          company: "Test",
          domain,
          signals: [{ text, sourceUrl: "https://vendor.test/news" }],
        },
      ]);
    expect(fp("corrected text")).not.toBe(fp("old text"));
  });
  it("keeps the newer cache entry if a superseded load finishes last", async () => {
    const cache = new KeyedTtlCache<string>({
      scope: "lookup",
      ttlMs: 30_000,
      staleTtlMs: 300_000,
    });
    let release!: (value: string) => void;
    const first = cache.getOrLoad("k", () => new Promise<string>((r) => (release = r)), { now: 0 });
    await cache.getOrLoad("k", async () => "new", { now: SHARE_LOAD_MS + 1 });
    expect(cache.peek("k", SHARE_LOAD_MS + 2)).toBe("new");
    release("old");
    await first;
    expect(cache.peek("k", SHARE_LOAD_MS + 3)).toBe("new");
  });
});

describe("Action coverage and decision receipts", () => {
  const run = (body: unknown, env: Record<string, string> = {}) =>
    runBoomerGate({
      config: parseGateConfig({ INPUT_DOMAINS: domain, ...env }, []),
      fetchImpl: async () => Response.json(body),
      log: () => {},
      errorLog: () => {},
    });
  function receipt() {
    const asOf = new Date().toISOString();
    const vendor = {
      domain,
      scored: true,
      unavailable: false,
      incomplete: false,
      pass: true,
      score: 30,
      methodVersion,
      incidentLevel: "none",
      scoreBasis: "percentile",
      rankPool: { size: 14, methodVersion, asOf },
      reasons: [],
    };
    return {
      ok: true,
      generatedAt: asOf,
      passCount: 1,
      overallPass: true,
      requestedCount: 1,
      policy: { blockActiveCritical: true, maxScore: 60, allowIncomplete: false },
      vendors: [vendor],
    };
  }
  it("does not approve incomplete, duplicated or unconfirmed input sets", async () => {
    const body = receipt();
    expect((await run(body)).exitCode).toBe(0);
    const v = body.vendors[0]!;
    const stale = new Date(Date.now() - 120_000).toISOString();
    const patches = [
      { domain: "another.example" },
      { rankPool: null },
      { rankPool: { ...v.rankPool, size: 1 } },
      { rankPool: { ...v.rankPool, asOf: stale } },
      { rankPool: { ...v.rankPool, methodVersion: "other" } },
      { incidentLevel: "urgent" },
      { score: 61 },
      { scoreBasis: "legacy" },
      { incomplete: true },
      { scored: false },
      { unavailable: true },
      { pass: false },
      { pass: "true" },
      { scoreBasis: "singleton" },
    ];
    for (const patch of patches)
      expect((await run({ ...body, vendors: [{ ...v, ...patch }] })).exitCode).toBe(1);
    expect((await run({ ...body, generatedAt: stale })).exitCode).toBe(1);
    expect(
      (
        await run(
          { ...body, requestedCount: 2, passCount: 2, vendors: [v, v] },
          { INPUT_DOMAINS: domain + ",other.example" },
        )
      ).exitCode,
    ).toBe(1);
  });
  it("refuses empty and oversized inputs without sending or echoing any values", async () => {
    const envBody = "UNKNOWN_TOKEN = https://sensitive.invalid/stripe.com?token=private";
    for (const file of [".env.example", "folder/.env.preview", "service.env"]) {
      const readFile = vi.fn(() => envBody);
      const errorLog = vi.fn(),
        fetchImpl = vi.fn();
      const r = await runBoomerGate({
        config: parseGateConfig({ INPUT_DOMAINS: domain, INPUT_MANIFEST_FILES: file }, []),
        readFile,
        errorLog,
        fetchImpl,
      });
      expect(r.exitCode).toBe(1);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(/private|sensitive/);
    }
    const fetchImpl = vi.fn(),
      errorLog = vi.fn();
    const many = Array.from({ length: 26 }, (_, i) => "vendor" + i + ".test");
    const r = await runBoomerGate({ config: parseGateConfig({}, many), fetchImpl, errorLog });
    expect(r.exitCode).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(errorLog).toHaveBeenCalledWith(expect.stringMatching(/26 vendors.*25 vendor/));
  });
  it.each([
    ["requirements.txt", "openai[realtime]==1.2.3\nstripe >= 1.1; python_version > '3.10'"],
    [
      "pyproject.toml",
      '[project]\ndependencies = [\n  "openai[realtime]==1.2.3",\n  "stripe >= 1.1",\n]',
    ],
    [".env.production", "export OPENAI_API_KEY = whatever\nSTRIPE_SECRET=private"],
  ] as const)("shares file-type rules for %s", (name, body) => {
    const expected = ["openai.com", "stripe.com"];
    expect(extractDomainsFromManifestText(body, name)).toEqual(expected);
    expect(extractVendorsFromManifest(body, name).domains).toEqual(expected);
  });
});
