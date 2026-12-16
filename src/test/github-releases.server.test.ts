import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearGithubCachesForTest,
  fetchGithubReleases,
  type GithubFetchOutcome,
} from "@/lib/official-records.server";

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
  clearGithubCachesForTest();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

  it("logs once per null path without leaking GITHUB_TOKEN, isolates repo AbortSignal, and never retries 403/429", async () => {
    vi.stubEnv("GITHUB_TOKEN", "ghp_super_secret_token_never_log");

    // 1. 403 rate limit: no retry, logs path and x-ratelimit-remaining, never logs token
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const rateOutcomes: GithubFetchOutcome[] = [];
    const rateFetch = vi.fn(async () =>
      jsonResponse({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" }),
    );
    vi.stubGlobal("fetch", rateFetch);
    expect(
      await fetchGithubReleases("okta.com", "Okta", NOW, {
        onOutcome: (o) => rateOutcomes.push(o),
      }),
    ).toBeNull();
    expect(rateFetch).toHaveBeenCalledTimes(1);
    expect(rateOutcomes).toEqual(["rate_limited"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("403/429 rate limit");
    expect(warnSpy.mock.calls[0]?.[0]).toContain("x-ratelimit-remaining=0");
    expect(warnSpy.mock.calls[0]?.[0]).not.toContain("ghp_super_secret_token_never_log");

    // 2. non-200 (e.g. 401): no retry, logs non-200 once
    clearGithubCachesForTest();
    warnSpy.mockClear();
    const non200Outcomes: GithubFetchOutcome[] = [];
    const non200Fetch = vi.fn(async () =>
      jsonResponse({ message: "Bad credentials" }, 401, { "x-ratelimit-remaining": "58" }),
    );
    vi.stubGlobal("fetch", non200Fetch);
    expect(
      await fetchGithubReleases("okta.com", "Okta", NOW, {
        onOutcome: (o) => non200Outcomes.push(o),
      }),
    ).toBeNull();
    expect(non200Fetch).toHaveBeenCalledTimes(1);
    expect(non200Outcomes).toEqual(["non_200"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("non-200");
    expect(warnSpy.mock.calls[0]?.[0]).toContain("x-ratelimit-remaining=58");

    // 3. exception: no retry, logs exception once
    clearGithubCachesForTest();
    warnSpy.mockClear();
    const errOutcomes: GithubFetchOutcome[] = [];
    const errFetch = vi.fn(async () => {
      throw new TypeError("network down");
    });
    vi.stubGlobal("fetch", errFetch);
    expect(
      await fetchGithubReleases("okta.com", "Okta", NOW, {
        onOutcome: (o) => errOutcomes.push(o),
      }),
    ).toBeNull();
    expect(errFetch).toHaveBeenCalledTimes(1);
    expect(errOutcomes).toEqual(["exception"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("exception");

    // 4. no org accepted: logs once
    clearGithubCachesForTest();
    warnSpy.mockClear();
    const noOrgOutcomes: GithubFetchOutcome[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { login: "other", type: "Organization", blog: "https://different.example" },
          200,
          { "x-ratelimit-remaining": "57" },
        ),
      ),
    );
    expect(
      await fetchGithubReleases("okta.com", "Okta", NOW, {
        onOutcome: (o) => noOrgOutcomes.push(o),
      }),
    ).toBeNull();
    expect(noOrgOutcomes).toEqual(["no_org_accepted"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("no org accepted");

    // 5. Repo list gets its own AbortSignal distinct from org lookup signal
    clearGithubCachesForTest();
    warnSpy.mockClear();
    const seenSignals: AbortSignal[] = [];
    const okOutcomes: GithubFetchOutcome[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (init?.signal) seenSignals.push(init.signal);
        if (url === "https://api.github.com/orgs/okta") {
          return jsonResponse({ login: "okta", type: "Organization", blog: "https://okta.com" });
        }
        if (url.includes("/repos?")) {
          return jsonResponse([{ name: "okta-sdk-js", pushed_at: pushedAt }]);
        }
        if (url.endsWith("/releases.atom")) {
          return new Response(atomFeed("okta", "okta-sdk-js", 3));
        }
        throw new Error(`Unexpected: ${url}`);
      }),
    );
    const ok = await fetchGithubReleases("okta.com", "Okta", NOW, {
      onOutcome: (o) => okOutcomes.push(o),
    });
    expect(ok?.org).toBe("okta");
    expect(okOutcomes).toEqual(["ok"]);
    expect(seenSignals.length).toBeGreaterThanOrEqual(2);
    expect(seenSignals[0]).not.toBe(seenSignals[1]);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("retries once after 400 ms on 5xx and abort timeout, logging once when retry fails", async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    // 502 followed by 200 succeeds on retry
    let calls502 = 0;
    const outcomes502: GithubFetchOutcome[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url === "https://api.github.com/orgs/retry502") {
          calls502 += 1;
          return calls502 === 1
            ? jsonResponse({ message: "Bad Gateway" }, 502)
            : jsonResponse({ login: "retry502", type: "Organization", blog: "https://retry502.example" });
        }
        if (url.includes("/repos?")) {
          return jsonResponse([{ name: "sdk", pushed_at: pushedAt }]);
        }
        if (url.endsWith("/releases.atom")) {
          return new Response(atomFeed("retry502", "sdk", 3));
        }
        return jsonResponse(null, 404);
      }),
    );

    const p502 = fetchGithubReleases("retry502.example", "Retry502", NOW, {
      onOutcome: (o) => outcomes502.push(o),
    });
    await vi.advanceTimersByTimeAsync(400);
    const res502 = await p502;
    expect(calls502).toBe(2);
    expect(res502?.org).toBe("retry502");
    expect(outcomes502).toEqual(["ok"]);
    expect(warnSpy).not.toHaveBeenCalled();

    // Abort timeout twice -> retries once after 400 ms, then logs once and returns null
    clearGithubCachesForTest();
    warnSpy.mockClear();
    let abortCalls = 0;
    const timeoutOutcomes: GithubFetchOutcome[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        abortCalls += 1;
        const err = new Error("The operation timed out");
        err.name = "TimeoutError";
        throw err;
      }),
    );
    const pAbort = fetchGithubReleases("timeout.example", "Timeout", NOW, {
      onOutcome: (o) => timeoutOutcomes.push(o),
    });
    await vi.advanceTimersByTimeAsync(400);
    expect(await pAbort).toBeNull();
    expect(abortCalls).toBe(2);
    expect(timeoutOutcomes).toEqual(["timeout"]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("abort timeout");
  });
});
