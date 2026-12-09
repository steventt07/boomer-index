import { describe, expect, it } from "vitest";
import type { CohortData } from "@/lib/cohorts";
import type { Fortune500Data } from "@/lib/fortune500";
import type { LeaderboardData } from "@/lib/leaderboard";
import {
  buildSearchIndex,
  filterSearchSuggestions,
  pickQuickTryCompanies,
} from "@/lib/search-suggestions";
import { signalSourceTag } from "@/lib/signal-tags";

const board: LeaderboardData = {
  leastCooked: [
    {
      name: "Anthropic",
      domain: "anthropic.com",
      logo: "https://cdn.example/anthropic.png",
      score: 18,
      incomplete: false,
      scoredAt: "2026-12-08T00:00:00Z",
      industry: "Tech/AI",
    },
  ],
  mostCooked: [],
  recent: [
    {
      name: "Vercel",
      domain: "vercel.com",
      logo: null,
      score: 22,
      incomplete: false,
      scoredAt: "2026-12-08T00:00:00Z",
      industry: "Tech/Cloud",
    },
  ],
  industries: ["Tech/AI", "Tech/Cloud"],
  industryAverages: [],
};

const aiLabs: CohortData = {
  key: "ai-labs",
  title: "AI Labs",
  description: "AI Labs",
  coverage: { total: 40, scored: 2, incomplete: 0, queued: 1, failed: 0, pending: 37 },
  averageScore: 29,
  rows: [
    {
      rank: 1,
      company: "OpenAI",
      domain: "openai.com",
      meta: "Frontier",
      status: "scored",
      name: "OpenAI",
      logo: "https://cdn.example/openai.png",
      score: 40,
      scoredAt: "2026-12-08T00:00:00Z",
    },
    {
      rank: 2,
      company: "Anthropic",
      domain: "anthropic.com",
      meta: "Frontier",
      status: "scored",
      name: "Anthropic",
      logo: null,
      score: 18,
      scoredAt: "2026-12-08T00:00:00Z",
    },
  ],
};

const yc: CohortData = {
  key: "yc",
  title: "YC Companies",
  description: "YC",
  coverage: { total: 57, scored: 1, incomplete: 0, queued: 0, failed: 0, pending: 56 },
  averageScore: 14,
  rows: [
    {
      rank: 1,
      company: "Stripe",
      domain: "stripe.com",
      meta: "S09",
      status: "scored",
      name: "Stripe",
      logo: null,
      score: 14,
      scoredAt: "2026-12-08T00:00:00Z",
    },
    {
      rank: 36,
      company: "PostHog",
      domain: "posthog.com",
      meta: "W20",
      status: "pending",
      name: "PostHog",
      logo: null,
      score: null,
      scoredAt: null,
    },
  ],
};

const fortune500: Fortune500Data = {
  maxRank: 500,
  coverage: { total: 500, scored: 1, incomplete: 0, queued: 0, failed: 0, pending: 499 },
  rows: [
    {
      rank: 1,
      company: "Amazon",
      domain: "amazon.com",
      status: "scored",
      name: "Amazon",
      logo: null,
      score: 36,
      scoredAt: "2026-12-08T00:00:00Z",
    },
  ],
};

describe("search index and suggestions", () => {
  const index = buildSearchIndex(board, { aiLabs, yc }, fortune500);

  it("deduplicates domains across board, AI Labs, YC, and Fortune 500 while preserving real scores and logos", () => {
    expect(index.filter((c) => c.domain === "anthropic.com")).toHaveLength(1);
    const anthropic = index.find((c) => c.domain === "anthropic.com")!;
    expect(anthropic).toMatchObject({
      hasLookup: true,
      score: 18,
      logo: "https://cdn.example/anthropic.png",
      tag: "AI Labs · Tech/AI",
    });

    // Unscored Fortune 500 catalog entries are searchable even though fortune500.rows omits pending
    expect(index.find((c) => c.domain === "walmart.com")).toMatchObject({
      tag: "Fortune 500",
      hasLookup: false,
      rank: 2,
    });
    // Non-cohort leaderboard entries are included too
    expect(index.find((c) => c.domain === "vercel.com")).toMatchObject({
      hasLookup: true,
      score: 22,
    });
  });

  it("ranks exact matches and scored companies ahead of unscored matches, and supports batch/#rank queries", () => {
    expect(filterSearchSuggestions(index, "")).toEqual([]);

    const openMatches = filterSearchSuggestions(index, "open", 5);
    expect(openMatches[0]?.domain).toBe("openai.com");

    const w20Matches = filterSearchSuggestions(index, "W20", 5);
    expect(w20Matches.some((m) => m.domain === "posthog.com")).toBe(true);

    const exact = filterSearchSuggestions(index, "stripe.com", 5);
    expect(exact[0]?.domain).toBe("stripe.com");

    const rankOne = filterSearchSuggestions(index, "#1", 5);
    expect(rankOne.some((m) => m.rank === 1)).toBe(true);
  });

  it("picks scored showcase companies first for quick-try pills", () => {
    const picks = pickQuickTryCompanies(index, 4);
    expect(picks.map((p) => p.domain)).toEqual([
      "openai.com",
      "anthropic.com",
      "stripe.com",
      "amazon.com",
    ]);
  });
});

describe("signalSourceTag", () => {
  it("classifies official security, vulnerability, deployment, and agentic sources", () => {
    expect(
      signalSourceTag({ text: "SEC filing (Form 8-K)", sourceUrl: "https://www.sec.gov/x" }),
    ).toEqual({ label: "SEC 8-K", official: true });
    expect(
      signalSourceTag({ text: "CISA KEV lists 2 CVEs", sourceUrl: "https://www.cisa.gov/kev" }),
    ).toEqual({ label: "CISA KEV", official: true });
    expect(
      signalSourceTag({
        text: "FedRAMP Authorized: 3 cloud offerings",
        sourceUrl: "https://marketplace.fedramp.gov/",
      }),
    ).toEqual({ label: "FedRAMP", official: true });
    expect(
      signalSourceTag({
        text: "Bug bounty policy listed (Disclose.io)",
        sourceUrl: "https://example.com/security",
      }),
    ).toEqual({ label: "Disclose.io", official: true });
    expect(
      signalSourceTag({
        text: "CVE-2025-1234: patched",
        sourceUrl: "https://nvd.nist.gov/vuln/detail/CVE-2025-1234",
        evidenceUrl: "https://github.com/acme/repo/commit/123",
        evidenceLabel: "OSV / GitHub fix",
      }),
    ).toEqual({ label: "OSV", official: true });
    expect(
      signalSourceTag({
        text: "MCP server: found (MCP Registry)",
        sourceUrl: "https://registry.modelcontextprotocol.io/v0/servers",
      }),
    ).toEqual({ label: "MCP Registry", official: true });
    expect(
      signalSourceTag({
        text: "Public status page (official feed checked)",
        sourceUrl: "https://status.example.com",
      }),
    ).toEqual({ label: "Status", official: true });
    expect(
      signalSourceTag({
        text: "Company incident reported in tech press",
        sourceUrl: "https://news.ycombinator.com/item?id=1",
      }),
    ).toBeNull();
  });
});
