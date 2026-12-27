import { webcrypto } from "node:crypto";
import { gzipSync } from "node:zlib";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { maintainAnalysisProjection } from "@/lib/analysis-maintenance.server";
import { decodeProjection, encodeProjection } from "@/lib/analysis-projection.server";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import type { LeaderboardRow } from "@/lib/leaderboard";
import type { BoomerResult, Metric } from "@/lib/scoring";
import { analysisRow, analysisInput, historyInput, metricKeys } from "@/lib/public-analysis";
import {
  analyzeCompanies,
  getCompanyHistory,
  analysisResponse,
  historyResponse,
  readAnalysisSnapshot,
} from "@/lib/public-analysis.server";
import { clearAllServerCachesForTest, invalidateServerCaches } from "@/lib/server-cache";

const mock = vi.hoisted(() => ({ board: vi.fn(), inputs: vi.fn(), history: vi.fn() }));
const store = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  abortSignal: vi.fn(),
  maybeSingle: vi.fn(),
  upsert: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: store }));
vi.mock("@/lib/leaderboard.server", () => ({
  readLeaderboard: mock.board,
  readAnalysisInputs: mock.inputs,
  readAnalysisRanks: async (check: unknown) => check,
}));
vi.mock("@/lib/history.server", () => ({ readAnalysisHistory: mock.history }));

const day = "2026-12-01";
function example(
  domain: string,
  rank: number,
  credit: number | null,
  options: Partial<LeaderboardRow> = {},
) {
  const row: LeaderboardRow = {
    domain,
    name: domain,
    logo: null,
    industry: "Tech/Software",
    score: (rank - 1) * 50,
    rawScore: 10 * rank,
    incomplete: false,
    scoreBasis: "percentile",
    scoredAt: day + "T00:00:00Z",
    methodVersion: CURRENT_METHOD_VERSION,
    rankPool: {
      rank,
      companiesAtRank: rank === 1 ? 2 : 1,
      totalRanks: 3,
      size: 4,
      methodVersion: CURRENT_METHOD_VERSION,
    },
    ...options,
  };
  const ai: Metric = {
    key: "aiNative",
    name: "AI-native work",
    baseWeight: 60,
    usedWeight: credit === null ? 0 : 60,
    score: credit === null ? null : 50 - credit / 2,
    noData: credit === null,
    explanation: "internal description",
    signals:
      credit === null
        ? []
        : [
            {
              text: "source",
              sourceUrl: "https://example.org/research",
              moreSources: [
                "https://example.org/research",
                "javascript:alert(0)",
                "https://bad:secret@example.org",
              ],
            },
          ],
    ...(credit !== null
      ? {
          aiNative: {
            reviewedOn: day,
            modelCredit: credit,
            productCredit: null,
            credit,
            deploymentChecks: 0,
          },
        }
      : rank === 2
        ? { neutralAiReview: { reviewedOn: day, sources: ["https://example.org/report"] } }
        : {}),
  };
  const report: BoomerResult = {
    company: { name: row.name, domain, logo: null },
    industry: row.industry ?? null,
    score: row.rawScore ?? null,
    missingMetrics: [],
    incomplete: false,
    cached: true,
    researchedAt: row.scoredAt,
    metrics: [
      ai,
      {
        name: "Default",
        key: "rateOfChange",
        noData: false,
        baseWeight: 2,
        usedWeight: 2,
        score: 50,
        signals: [],
        explanation: "default",
      },
    ],
  };
  return { row, report };
}
function dataset() {
  return [
    example("later.example", 3, null, {
      name: ' =danger,"test"',
      reviewPending: true,
      industry: null,
    }),
    example("mistral.ai", 2, null, { industry: "Finance", reviewPending: true }),
    example("openai.com", 1, 0),
    example("anthropic.com", 1, 95),
  ];
}
let rows = dataset();
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  clearAllServerCachesForTest();
  vi.resetAllMocks();
  rows = dataset();
  for (const fn of [store.from, store.select, store.eq, store.abortSignal])
    fn.mockReturnValue(store);
  store.maybeSingle.mockResolvedValue({ data: null, error: null });
  store.upsert.mockResolvedValue({ error: null });
  mock.inputs.mockResolvedValue({ revision: null });
  mock.board.mockImplementation(async (_industry, _limit, _order, collector) => {
    for (const { row, report } of rows) collector.collect(row, report);
    return { mostCooked: rows.map((x) => x.row) };
  });
});
const rest = (q = "") =>
  analysisResponse(new URL("https://example.org/api/public/v1/leaderboard?view=analysis" + q));

describe("read-only research exports", () => {
  it("normalizes, deduplicates and validates inputs before touching the database", async () => {
    expect(
      analysisInput(25, 10).parse({ domains: ["www.OPENAI.com", "openai.com"] }).domains,
    ).toEqual(["openai.com"]);
    for (const query of [
      "&format=tsv",
      "&sort=most",
      "&limit=0",
      "&limit=1.5",
      "&limit=101",
      "&offset=-1",
      "&limit=1&limit=2",
      "&offset=1e2",
      "&view=analysis",
      "&cohort=other",
      "&domains=oops",
      "&domains=foo.com,",
      "&domains=https://openai.com",
      "&offset=1000001",
      "&snapshot=x",
      "&format=csv&limit=10001",
      "&flag=1",
      "&review=weird",
      "&industry=Unknown",
    ]) {
      expect((await rest(query)).status, query).toBe(400);
    }
    for (const args of [
      { limit: "3" },
      { limit: 26 },
      { domains: Array(26).fill("a.example") },
      { domains: "openai.com" },
      { offset: 1.5 },
      { format: "csv" },
      [],
    ]) {
      expect(await analyzeCompanies(args)).toMatchObject({ ok: false, code: "invalid_params" });
    }
    expect(mock.board).not.toHaveBeenCalled();
  });
  it("coalesces the whole set across formats, preserves tied global places and summarizes before slicing", async () => {
    const requests = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        analyzeCompanies({ limit: 1, offset: i % 4 }, i % 2 ? "json" : "mcp"),
      ),
    );
    const data = requests[0]!;
    if (!data.ok) throw new Error(data.message);
    expect(data).toMatchObject({
      count: 1,
      total: 4,
      rankPoolSize: 4,
      nextOffset: 1,
      totalRanks: 3,
      paidCreditsUsed: 0,
      summary: {
        meanScore: 37.5,
        qualifying: 2,
        neutral: 1,
        unreviewed: 1,
        meanQualifyingCredit: 47.5,
        pending: 2,
        metrics: {
          aiNative: { count: 2, mean: 26.25 },
          rateOfChange: { count: 0, mean: null },
          security: { count: 0, mean: null },
        },
      },
    });
    expect(data.companies[0]).toMatchObject({
      domain: "anthropic.com",
      rank: 1,
      companiesAtRank: 2,
      ai: { credit: 95, sources: ["https://example.org/research"] },
    });
    expect(Object.keys(data.companies[0]!.metrics)).toEqual(metricKeys);
    expect(requests[1]).toMatchObject({
      companies: [{ domain: "openai.com", rank: 1, ai: { status: "qualifying", credit: 0 } }],
    });
    expect(requests[2]).toMatchObject({
      companies: [
        {
          rank: 2,
          ai: { status: "neutral", credit: null, sources: ["https://example.org/report"] },
        },
      ],
    });
    expect(JSON.stringify(requests)).not.toMatch(/internal description|secret|javascript/);
    const csv = await rest("&format=csv&snapshot=" + data.snapshot);
    expect(csv.headers.get("X-Boomer-Snapshot")).toBe(data.snapshot);
    expect(csv.headers.get("X-Total-Count")).toBe("4");
    expect(csv.headers.get("Access-Control-Expose-Headers")).toContain("X-Next-Offset");
    const text = await csv.text();
    expect(text.split("\r\n")[0]!.split(",")).toHaveLength(49);
    expect(text).toContain('"\' =danger,""test"""');
    expect(await (await rest("&format=csv")).text()).toBe(text);
    const restricted = await rest("&review=clear&format=csv&limit=1");
    expect(restricted.headers.get("X-Next-Offset")).toBe("1");
    expect(await restricted.text()).not.toContain("danger");
    expect(mock.board).toHaveBeenCalledOnce();
  });
  it("intersects filters, lists unmatched domains and keeps missing credit behind zero", async () => {
    const filtered = await analyzeCompanies({
      cohort: "AI Labs",
      industry: "Finance",
      review: "pending",
      domains: ["mistral.ai", "openai.com", "unknown.example"],
    });
    expect(filtered).toMatchObject({
      total: 1,
      companies: [{ domain: "mistral.ai", rank: 2 }],
      unmatchedDomains: ["openai.com", "unknown.example"],
    });
    const ordered = await analyzeCompanies({ sort: "aiCredit" });
    if (!ordered.ok) throw Error(ordered.message);
    expect(ordered.companies.map((c) => c.ai.credit)).toEqual([95, 0, null, null]);
    expect(await analyzeCompanies({ industry: "Uncategorized" })).toMatchObject({
      total: 1,
      companies: [{ rank: 3 }],
    });
    expect(await analyzeCompanies({ review: "clear", industry: "Finance" })).toMatchObject({
      total: 0,
      summary: { meanScore: null },
      companies: [],
      nextOffset: null,
    });
  });
  it("ignores wall time and input order in snapshot IDs but detects changed flags or sources", async () => {
    const first = await readAnalysisSnapshot();
    rows.reverse();
    expect((await readAnalysisSnapshot()).snapshot).toBe(first.snapshot);
    rows[0]!.row.reviewPending = true;
    const second = await readAnalysisSnapshot();
    expect(second.snapshot).not.toBe(first.snapshot);
    rows[0]!.report.metrics[0]!.signals[0]!.sourceUrl = "https://other.example";
    expect((await readAnalysisSnapshot()).snapshot).not.toBe(second.snapshot);
    const changed = await rest("&offset=2&snapshot=" + first.snapshot);
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "snapshot_changed" });
  });
  it("never revives stale data on failure or caches an unknown incident review", async () => {
    rows[1]!.row.reviewUnknown = true;
    expect(await analyzeCompanies({ review: "unknown" })).toMatchObject({
      total: 1,
      summary: { unknown: 1 },
    });
    rows[1]!.row.reviewUnknown = false;
    expect(await analyzeCompanies({ review: "unknown" })).toMatchObject({ total: 0 });
    expect(mock.board).toHaveBeenCalledTimes(2);
    invalidateServerCaches({ scopes: ["leaderboard"] });
    mock.board.mockRejectedValueOnce(Error("secret database error"));
    const r = await rest();
    expect(r.status).toBe(503);
    expect(await r.text()).not.toContain("secret");
    const { row, report } = rows[0]!;
    expect(() => analysisRow({ ...row, incomplete: true }, report)).toThrow();
    expect(() => analysisRow({ ...row, domain: "other.example" }, report)).toThrow();
  });
});

describe("shared public rankings", () => {
  const revision = "a".repeat(64);
  it("stores a smaller private copy and round-trips multibyte data across chunks", async () => {
    const json = JSON.stringify(Array.from({ length: 5000 }, (_, i) => [i, "日本語 💡 café"]));
    const encoded = await encodeProjection(json);
    expect(encoded).toMatch(/^gz1:/);
    expect(encoded!.length).toBeLessThan(json.length / 2);
    expect(await decodeProjection(encoded!)).toBe(json);
    expect(await decodeProjection(json)).toBe(json);
    expect(await encodeProjection("{}")).toBe("{}");
    await expect(decodeProjection(encoded!.slice(0, -10))).rejects.toThrow();
  });
  it("caps both raw and compressed projections by decoded bytes", async () => {
    const large = "é".repeat(2 * 1024 * 1024 + 1);
    expect(await encodeProjection(large)).toBeNull();
    await expect(decodeProjection(large)).rejects.toThrow("too large");
    const encoded = "gz1:" + gzipSync(large).toString("base64");
    await expect(decodeProjection(encoded)).rejects.toThrow("too large");
  });
  async function prepare() {
    mock.inputs.mockResolvedValue({ revision });
    await maintainAnalysisProjection();
    expect(store.from).toHaveBeenCalledWith("analysis_snapshot_cache");
    expect(store.eq).toHaveBeenCalledWith("id", "current");
    expect(store.upsert).toHaveBeenCalledOnce();
    const data = store.upsert.mock.calls[0]![0];
    expect(data).toMatchObject({ id: "current", revision });
    expect(data.payload).not.toMatch(/internal description|secret|javascript/);
    store.maybeSingle.mockResolvedValue({ data, error: null });
    store.upsert.mockClear();
    mock.board.mockClear();
    return data;
  }

  it("rechecks inputs, keeps pagination stable and never writes from public reads", async () => {
    const data = await prepare();
    const saved = JSON.parse(data.payload);
    const page = await analyzeCompanies({ limit: 2 });
    expect(page).toMatchObject({
      total: 4,
      totalRanks: 3,
      snapshot: saved.snapshot,
      companies: saved.rows.slice(0, 2),
    });
    expect(page).not.toHaveProperty("revision");
    expect(mock.inputs).toHaveBeenCalledTimes(2);
    const refreshed = await readAnalysisSnapshot();
    expect(refreshed.rows).toEqual(saved.rows);
    expect(refreshed.snapshot).toBe(saved.snapshot);
    store.maybeSingle.mockClear();
    expect((await readAnalysisSnapshot(refreshed)).rows).toBe(refreshed.rows);
    expect(store.maybeSingle).not.toHaveBeenCalled();
    await maintainAnalysisProjection();
    expect(mock.board).not.toHaveBeenCalled();
    expect(store.upsert).not.toHaveBeenCalled();
  });
  it("rejects changed, uncheckable, malformed and tampered copies", async () => {
    const data = await prepare();
    const saved = JSON.parse(data.payload);
    rows[0]!.row.name = "New name";
    for (const current of ["b".repeat(64), null]) {
      mock.inputs.mockResolvedValueOnce({ revision: current });
      const fresh = await readAnalysisSnapshot();
      expect(fresh.snapshot).not.toBe(saved.snapshot);
      expect(fresh.rows.find((r) => r.domain === rows[0]!.row.domain)?.name).toBe("New name");
    }
    for (const payload of [
      "gz1:invalid",
      "{",
      "{}",
      JSON.stringify({ ...saved, revision: "b".repeat(64) }),
      JSON.stringify({ ...saved, rows: saved.rows.slice(1) }),
      JSON.stringify({ ...saved, rows: [null] }),
    ]) {
      store.maybeSingle.mockResolvedValueOnce({ data: { ...data, payload } });
      expect((await readAnalysisSnapshot()).snapshot).not.toBe(saved.snapshot);
    }
    store.maybeSingle.mockRejectedValueOnce(new Error("unreachable"));
    expect((await readAnalysisSnapshot()).snapshot).not.toBe(saved.snapshot);
    mock.inputs.mockRejectedValueOnce(new Error("database unavailable"));
    expect((await rest()).status).toBe(503);
    expect(store.upsert).not.toHaveBeenCalled();
  });
  it("never publishes an unknown review or a projection without a verifiable revision", async () => {
    await maintainAnalysisProjection();
    mock.inputs.mockResolvedValue({ revision });
    rows[0]!.row.reviewUnknown = true;
    await maintainAnalysisProjection();
    expect(store.upsert).not.toHaveBeenCalled();
    store.maybeSingle.mockResolvedValueOnce({ error: { message: "no cache table" } });
    await expect(maintainAnalysisProjection()).rejects.toThrow("Saved ranking unavailable");
    expect(store.upsert).not.toHaveBeenCalled();
  });
});

describe("saved history", () => {
  it("validates the exclusive UTC cursor and reports failures without revealing database errors", async () => {
    for (const args of [
      { before: "2026-02-29" },
      { before: "2026-12-01T10:00Z" },
      { limit: 366 },
      { domain: "localhost" },
      { extra: true },
    ]) {
      expect(historyInput.safeParse({ domain: "openai.com", ...args }).success).toBe(false);
    }
    const read = () =>
      historyResponse(new URL("https://example.org/?view=history&domain=openai.com"));
    mock.history.mockResolvedValueOnce(null).mockRejectedValueOnce(Error("sensitive"));
    expect((await read()).status).toBe(404);
    const bad = await read();
    expect(bad.status).toBe(503);
    expect(await bad.text()).not.toContain("sensitive");
  });
  it("returns raw values, nulls and restatements in order, with relevant notes only", async () => {
    mock.history.mockResolvedValue({
      canonicalDomain: "new.example",
      points: [1, 2, 3, 4].map((i) => ({
        date: "2026-11-0" + i,
        score: i === 3 ? null : i,
        restated: i === 2,
        methodVersion: i === 1 ? "old" : "new",
      })),
      annotations: [
        { key: "old" },
        { key: "new", title: "New", impacts: [{ domain: "private.example" }] },
      ],
    });
    const data = await getCompanyHistory({
      domain: "WWW.Old.example",
      limit: 2,
      before: "2026-11-04",
    });
    expect(data).toMatchObject({
      domain: "old.example",
      canonicalDomain: "new.example",
      count: 2,
      total: 4,
      nextBefore: "2026-11-02",
      scoreBasis: "raw",
      points: [{ rawScore: 2, restated: true }, { rawScore: null }],
      annotations: [{ key: "new" }],
    });
    expect(JSON.stringify(data)).not.toContain("private");
  });
});
