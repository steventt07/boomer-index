import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchGithubReleases } from "@/lib/official-records.server";

const NOW = Date.parse("2026-12-03T00:00:00Z");
const pushedAt = "2026-12-01T00:00:00Z";

function atomFeed(org: string, repo: string, count: number): string {
  const entries = Array.from({ length: count }, (_, index) => `
    <entry>
      <updated>2026-11-${String(index + 1).padStart(2, "0")}T00:00:00Z</updated>
      <link href="https://github.com/${org}/${repo}/releases/tag/v${index + 1}" />
      <title>v${index + 1}</title>
    </entry>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`;
}

function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchGithubReleases transport and cache", () => {
  it("uses two REST calls plus at most five Atom feeds, then reuses the cached records", async () => {
    const org = "linear";
    const repos = Array.from({ length: 6 }, (_, index) => ({ name: `repo-${index}`, pushed_at: pushedAt }));
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://api.github.com/orgs/linear") {
        return jsonResponse({ login: org, type: "Organization", blog: "https://linear.app" });
      }
      if (url === "https://api.github.com/orgs/linear/repos?type=public&sort=pushed&per_page=30") return jsonResponse(repos);
      if (url.startsWith("https://github.com/linear/") && url.endsWith("/releases.atom")) {
        const repo = url.split("/")[4]!;
        return new Response(atomFeed(org, repo, repo === "repo-0" ? 10 : 1));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await fetchGithubReleases("linear.app", "Linear", NOW);
    expect(first?.org).toBe("linear");
    expect(first?.repos).toHaveLength(5);
    expect(first?.dates).toHaveLength(14);
    expect(fetchMock).toHaveBeenCalledTimes(7);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).startsWith("https://api.github.com/"))).toHaveLength(2);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/repos/linear/repo-0/releases"))).toBe(false);

    const second = await fetchGithubReleases("linear.app", "Linear", NOW + 60_000);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("caches a rejected organization so repeat lookups make no REST calls", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ login: "unmatched", type: "Organization", blog: "https://other.example" }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchGithubReleases("unmatched.example", "Unmatched", NOW)).toBeNull();
    expect(await fetchGithubReleases("unmatched.example", "Unmatched", NOW + 60_000)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns no data when the org check exhausts its rate limit without cached records", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(null, 200, { "x-ratelimit-remaining": "0" })));
    expect(await fetchGithubReleases("limited.example", "Limited", NOW)).toBeNull();
  });

  it("falls back to stale cached records when GitHub is rate limited", async () => {
    let limited = false;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://api.github.com/orgs/stale") {
        return limited ? jsonResponse(null, 429) : jsonResponse({ login: "stale", type: "Organization", blog: "https://stale.example" });
      }
      if (url.includes("/repos?")) return jsonResponse([{ name: "app", pushed_at: pushedAt }]);
      if (url.endsWith("/releases.atom")) return new Response(atomFeed("stale", "app", 3));
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const first = await fetchGithubReleases("stale.example", "Stale", NOW);
    expect(first?.dates).toHaveLength(3);
    limited = true;
    const fallback = await fetchGithubReleases("stale.example", "Stale", NOW + 6 * 60 * 60 * 1000 + 1);
    expect(fallback).toEqual(first);
  });
});
