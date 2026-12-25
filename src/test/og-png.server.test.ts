import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCompanyPageHead } from "@/lib/company-seo";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import type { CachedLookupResponse } from "@/lib/leaderboard.server";
import type { BoomerResult } from "@/lib/scoring";
import { buildScoreCardSvg, buildSharePostText, buildUnscoredCardSvg } from "@/lib/share-card";
import { Route as OgPngRoute } from "@/routes/api/public/og.{$domain}[.]png";

const state = vi.hoisted(() => ({
  lookupByDomain: new Map<string, CachedLookupResponse>(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (config: unknown) => config,
}));

vi.mock("@/lib/cached-reads.server", () => ({
  getCachedCompanyLookup: vi.fn(
    async (domain: string): Promise<CachedLookupResponse> =>
      state.lookupByDomain.get(domain) ?? {
        ok: false,
        code: "not_found",
        message: "Not found",
      },
  ),
}));

const handlers = (
  OgPngRoute as unknown as {
    server: {
      handlers: {
        GET: (arg: { request: Request; params: { domain: string } }) => Promise<Response>;
        HEAD: (arg: { request: Request; params: { domain: string } }) => Promise<Response>;
      };
    };
  }
).server.handlers;

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrType = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  expect(ihdrType).toBe("IHDR");
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function makeResult(overrides: Partial<BoomerResult> = {}): BoomerResult {
  return {
    company: { name: "Stripe", domain: "stripe.com", logo: null },
    industry: "Finance",
    score: 9,
    incomplete: false,
    methodVersion: CURRENT_METHOD_VERSION,
    researchedAt: "2026-12-10T10:00:00Z",
    cached: true,
    missingMetrics: [],
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 40,
        score: 0,
        noData: false,
        explanation: "No breaches found.",
        signals: [{ text: "SEC check clean", sourceUrl: "https://stripe.com/security" }],
      },
      {
        key: "hygiene",
        name: "Email & web hygiene",
        baseWeight: 15,
        usedWeight: 15,
        score: 5,
        noData: false,
        explanation: "DMARC reject enforced.",
        signals: [],
      },
      {
        key: "agentic",
        name: "Agentic readiness",
        baseWeight: 10,
        usedWeight: 10,
        score: 20,
        noData: false,
        explanation: "Public API documented.",
        signals: [],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  state.lookupByDomain.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("OG PNG score card endpoint and share copy", () => {
  it("renders a valid 1200x630 PNG with cache headers, ETag, and HEAD support", async () => {
    state.lookupByDomain.set("stripe.com", { ok: true, result: makeResult() });
    const fetchMock = vi.fn(() => {
      throw new Error("OG PNG endpoint must never make external or context.dev calls");
    });
    vi.stubGlobal("fetch", fetchMock);

    const req = new Request("https://boomerindex.com/api/public/og/stripe.com.png");
    const res = await handlers.GET({ request: req, params: { domain: "stripe.com" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, no-cache, must-revalidate");
    const etag = res.headers.get("etag");
    expect(etag).toBeTruthy();

    const png = new Uint8Array(await res.arrayBuffer());
    expect(png.byteLength).toBeGreaterThan(10_000);
    expect(readPngDimensions(png)).toEqual({ width: 1200, height: 630 });

    const headRes = await handlers.HEAD({
      request: new Request("https://boomerindex.com/api/public/og/stripe.com.png", {
        method: "HEAD",
      }),
      params: { domain: "stripe.com" },
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-type")).toBe("image/png");
    expect(headRes.headers.get("content-length")).toBe(String(png.byteLength));
    expect(headRes.headers.get("etag")).toBe(etag);
    expect((await headRes.arrayBuffer()).byteLength).toBe(0);

    const conditionalRes = await handlers.GET({
      request: new Request("https://boomerindex.com/api/public/og/stripe.com.png", {
        headers: { "if-none-match": etag! },
      }),
      params: { domain: "stripe.com" },
    });
    expect(conditionalRes.status).toBe(304);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders incomplete cards without any overall number and labels stale methods honestly", async () => {
    const incompleteResult = makeResult({
      company: { name: "Partial Co", domain: "partial.test", logo: null },
      score: null,
      incomplete: true,
      methodVersion: "v7-subprocessor-hacks",
    });
    state.lookupByDomain.set("partial.test", { ok: true, result: incompleteResult });

    const svg = buildScoreCardSvg(incompleteResult);
    expect(svg).toContain("Incomplete: security data missing");
    expect(svg).toContain("scored under v7-subprocessor-hacks");
    expect(svg).not.toContain(CURRENT_METHOD_VERSION);

    const legacyResult = makeResult({
      company: { name: "Legacy Co", domain: "legacy.test", logo: null },
      score: 34,
    });
    delete legacyResult.methodVersion;
    const legacySvg = buildScoreCardSvg(legacyResult);
    expect(legacySvg).toContain("scored under legacy method");
    expect(legacySvg).not.toContain(CURRENT_METHOD_VERSION);

    const res = await handlers.GET({
      request: new Request("https://boomerindex.com/api/public/og/partial.test.png"),
      params: { domain: "partial.test" },
    });
    expect(res.status).toBe(200);
    expect(readPngDimensions(new Uint8Array(await res.arrayBuffer()))).toEqual({
      width: 1200,
      height: 630,
    });

    // ETag updates when researchedAt or methodVersion changes after a rescore.
    state.lookupByDomain.set("stripe.com", {
      ok: true,
      result: makeResult({ researchedAt: "2026-12-10T10:00:00Z", methodVersion: "v8-hygiene-kev" }),
    });
    const v8Res = await handlers.GET({
      request: new Request("https://boomerindex.com/api/public/og/stripe.com.png"),
      params: { domain: "stripe.com" },
    });
    state.lookupByDomain.set("stripe.com", {
      ok: true,
      result: makeResult({
        researchedAt: "2026-12-10T12:00:00Z",
        methodVersion: CURRENT_METHOD_VERSION,
      }),
    });
    const v9Res = await handlers.GET({
      request: new Request("https://boomerindex.com/api/public/og/stripe.com.png"),
      params: { domain: "stripe.com" },
    });
    expect(v8Res.headers.get("etag")).not.toBe(v9Res.headers.get("etag"));
  });

  it("renders generic/unscored PNG cards with 0 context.dev calls", async () => {
    const fetchMock = vi.fn(() => {
      throw new Error("Unscored OG card must never call fetch or context.dev");
    });
    vi.stubGlobal("fetch", fetchMock);

    const unscoredSvg = buildUnscoredCardSvg("unscored.test");
    expect(unscoredSvg).toContain("Look up unscored.test at boomerindex.com");

    const genericSvg = buildUnscoredCardSvg("");
    expect(genericSvg).toContain("Look up any company at boomerindex.com");

    const res = await handlers.GET({
      request: new Request("https://boomerindex.com/api/public/og/unscored.test.png"),
      params: { domain: "unscored.test" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(readPngDimensions(new Uint8Array(await res.arrayBuffer()))).toEqual({
      width: 1200,
      height: 630,
    });

    const invalidRes = await handlers.GET({
      request: new Request("https://boomerindex.com/api/public/og/not-a-domain.png"),
      params: { domain: "not-a-domain" },
    });
    expect(invalidRes.status).toBe(200);
    expect(readPngDimensions(new Uint8Array(await invalidRes.arrayBuffer()))).toEqual({
      width: 1200,
      height: 630,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses neutral share text and SEO copy free of shaming language", () => {
    const scored = makeResult({ rankPool: { size: 50, methodVersion: CURRENT_METHOD_VERSION } });
    const incomplete = makeResult({ score: null, incomplete: true });

    const scoredPost = buildSharePostText(scored);
    expect(scoredPost).toBe(
      "Stripe's tech is 9% cooked on the Boomer Index. Level: Frontier. 0% is best. Public facts, with sources: boomerindex.com/c/stripe.com",
    );
    const incompletePost = buildSharePostText(incomplete);
    expect(incompletePost).toContain("boomerindex.com/c/stripe.com");

    const head = buildCompanyPageHead("stripe.com", scored);
    const combined = [scoredPost, incompletePost, head.title, head.description, head.imageAlt].join(
      "\n",
    );

    expect(combined).not.toMatch(/\b(trash|worst|exposed|shame)\b/i);

    const thinPost = buildSharePostText(
      makeResult({
        metrics: makeResult({
          rankPool: { size: 50, methodVersion: CURRENT_METHOD_VERSION },
        }).metrics.slice(0, 2),
      }),
    );
    expect(thinPost).toContain("Thin evidence: 2/8 metrics");
  });
});
