import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyLookupEvent,
  createInitialLookupState,
  isStaleCachedReplacement,
  useSequencedLookup,
  type LookupResponseLike,
} from "@/components/report-lookup";
import { CURRENT_METHOD_VERSION } from "@/lib/history";
import type { BoomerResult } from "@/lib/scoring";

afterEach(() => {
  cleanup();
});

function makeResult(overrides: Partial<BoomerResult> & { domain?: string } = {}): BoomerResult {
  const domain = overrides.domain ?? "atlassian.com";
  return {
    company: overrides.company ?? { name: "Atlassian", domain, logo: null },
    industry: "Tech/Software",
    score: overrides.score ?? 32,
    incomplete: false,
    methodVersion: overrides.methodVersion ?? CURRENT_METHOD_VERSION,
    researchedAt: overrides.researchedAt ?? "2026-12-16T18:56:00.000Z",
    cached: overrides.cached ?? false,
    missingMetrics: [],
    metrics: [
      {
        key: "security",
        name: "Security posture",
        baseWeight: 40,
        usedWeight: 100,
        score: 32,
        noData: false,
        explanation: "Public signals.",
        signals: [],
      },
    ],
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("report lookup sequencing & stale-cache guard", () => {
  it("drops an older cached response that resolves after a newer refreshStale live lookup", () => {
    const staleCached = makeResult({
      domain: "atlassian.com",
      methodVersion: "v10.2-review-pending",
      researchedAt: "2026-12-15T12:00:00.000Z",
      cached: true,
      score: 41,
    });
    const freshLive = makeResult({
      domain: "atlassian.com",
      methodVersion: CURRENT_METHOD_VERSION,
      researchedAt: "2026-12-16T19:00:00.000Z",
      cached: false,
      score: 29,
    });

    let state = createInitialLookupState<BoomerResult>();
    state = applyLookupEvent(state, {
      type: "start",
      id: 1,
      startedAt: 100,
      kind: "cached",
      domainHint: "atlassian.com",
    }).state;
    state = applyLookupEvent(state, {
      type: "start",
      id: 2,
      startedAt: 200,
      kind: "live",
      domainHint: "atlassian.com",
      refreshStale: true,
    }).state;

    const liveOutcome = applyLookupEvent(state, {
      type: "resolve",
      id: 2,
      startedAt: 200,
      kind: "live",
      response: { ok: true, result: freshLive },
    });
    state = liveOutcome.state;
    expect(liveOutcome.committedResponse).toEqual({ ok: true, result: freshLive });
    expect(state.applied?.response.ok && state.applied.response.result.methodVersion).toBe(
      CURRENT_METHOD_VERSION,
    );

    const lateCachedOutcome = applyLookupEvent(state, {
      type: "resolve",
      id: 1,
      startedAt: 100,
      kind: "cached",
      response: { ok: true, result: staleCached },
    });
    state = lateCachedOutcome.state;
    expect(lateCachedOutcome.committedResponse).toBeUndefined();
    expect(state.applied?.response.ok && state.applied.response.result.score).toBe(29);
    expect(state.applied?.response.ok && state.applied.response.result.methodVersion).toBe(
      CURRENT_METHOD_VERSION,
    );
  });

  it("never lets a subsequent stale cached response replace a newer fresh result for the same domain", () => {
    const freshLive = makeResult({
      domain: "gitlab.com",
      methodVersion: CURRENT_METHOD_VERSION,
      researchedAt: "2026-12-16T19:00:00.000Z",
      cached: false,
      score: 24,
    });
    const staleIsolateCached = makeResult({
      domain: "gitlab.com",
      methodVersion: "v10.1-review-pending",
      researchedAt: "2026-12-14T08:00:00.000Z",
      cached: true,
      score: 44,
    });

    expect(isStaleCachedReplacement(staleIsolateCached, freshLive, "cached", "live")).toBe(true);

    let state = createInitialLookupState<BoomerResult>();
    state = applyLookupEvent(state, {
      type: "start",
      id: 1,
      startedAt: 100,
      kind: "live",
      domainHint: "gitlab.com",
      refreshStale: true,
    }).state;
    state = applyLookupEvent(state, {
      type: "resolve",
      id: 1,
      startedAt: 100,
      kind: "live",
      response: { ok: true, result: freshLive },
    }).state;

    // Even if a later cached lookup (e.g., from a warm Worker isolate) runs and finishes,
    // it must preserve the fresher v10.3 result instead of flipping back to pre-v10.3.
    state = applyLookupEvent(state, {
      type: "start",
      id: 2,
      startedAt: 300,
      kind: "cached",
      domainHint: "gitlab.com",
    }).state;
    const cachedOutcome = applyLookupEvent(state, {
      type: "resolve",
      id: 2,
      startedAt: 300,
      kind: "cached",
      response: { ok: true, result: staleIsolateCached },
    });
    state = cachedOutcome.state;
    expect(state.applied?.response.ok && state.applied.response.result.methodVersion).toBe(
      CURRENT_METHOD_VERSION,
    );
    expect(state.applied?.response.ok && state.applied.response.result.score).toBe(24);
  });

  it("switches cleanly to a different domain or a genuinely newer cached rescore", () => {
    const slackFresh = makeResult({
      domain: "slack.com",
      company: { name: "Slack", domain: "slack.com", logo: null },
      researchedAt: "2026-12-16T18:00:00.000Z",
      cached: false,
      score: 30,
    });
    const slackNewerCron = makeResult({
      domain: "slack.com",
      company: { name: "Slack", domain: "slack.com", logo: null },
      researchedAt: "2026-12-16T20:00:00.000Z",
      cached: true,
      score: 28,
    });
    const gitlabCached = makeResult({
      domain: "gitlab.com",
      company: { name: "GitLab", domain: "gitlab.com", logo: null },
      researchedAt: "2026-12-15T10:00:00.000Z",
      cached: true,
      score: 52,
    });

    expect(isStaleCachedReplacement(slackNewerCron, slackFresh, "cached", "live")).toBe(false);
    expect(isStaleCachedReplacement(gitlabCached, slackFresh, "cached", "live")).toBe(false);
  });

  it("handles Refresh to v10.3 end-to-end in useSequencedLookup without flipping back", async () => {
    const staleCached = makeResult({
      domain: "atlassian.com",
      methodVersion: "v10.2-review-pending",
      researchedAt: "2026-12-15T12:00:00.000Z",
      cached: true,
      score: 48,
    });
    const freshV103 = makeResult({
      domain: "atlassian.com",
      methodVersion: CURRENT_METHOD_VERSION,
      researchedAt: "2026-12-16T19:05:00.000Z",
      cached: false,
      score: 31,
    });

    const firstCached = deferred<LookupResponseLike<BoomerResult>>();
    const refreshLive = deferred<LookupResponseLike<BoomerResult>>();
    const secondCached = deferred<LookupResponseLike<BoomerResult>>();

    let cachedCall = 0;
    const runCached = vi.fn(() => {
      cachedCall += 1;
      return cachedCall === 1 ? firstCached.promise : secondCached.promise;
    });
    const runLive = vi.fn(() => refreshLive.promise);
    const onCommit = vi.fn();

    const { result } = renderHook(() => useSequencedLookup({ runCached, runLive, onCommit }));

    act(() => {
      result.current.startCached("atlassian.com");
    });
    expect(result.current.busy).toBe(true);
    expect(result.current.hasDomainLoadedOrPending("atlassian.com")).toBe(true);

    // User triggers "Refresh to v10.3" while or after cached lookup ran.
    act(() => {
      result.current.startLive("atlassian.com", { refreshStale: true });
    });
    expect(result.current.pendingLive).toBe(true);

    // Newer live lookup finishes first.
    await act(async () => {
      refreshLive.resolve({ ok: true, result: freshV103 });
      await Promise.resolve();
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.result?.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(result.current.result?.score).toBe(31);
    expect(onCommit).toHaveBeenCalledTimes(1);

    // Older cached response arrives late: must be ignored.
    await act(async () => {
      firstCached.resolve({ ok: true, result: staleCached });
      await Promise.resolve();
    });
    expect(result.current.result?.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(result.current.result?.score).toBe(31);
    expect(onCommit).toHaveBeenCalledTimes(1);

    // Closing and re-opening via a stale warm-isolate cache still keeps fresh v10.3.
    act(() => {
      result.current.clear();
    });
    expect(result.current.result).toBeUndefined();

    act(() => {
      result.current.startCached("atlassian.com");
    });
    await act(async () => {
      secondCached.resolve({ ok: true, result: staleCached });
      await Promise.resolve();
    });
    expect(result.current.result?.methodVersion).toBe(CURRENT_METHOD_VERSION);
    expect(result.current.result?.score).toBe(31);
  });
});
