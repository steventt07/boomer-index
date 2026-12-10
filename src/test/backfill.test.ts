import { describe, expect, it } from "vitest";
import {
  BACKFILL_TIERS,
  buildBackfillPlan,
  isLookupCurrentAndComplete,
  isMissingPriorityColumnError,
  tierLabelForPriority,
  type BackfillQueueInput,
} from "@/lib/backfill";

const CURRENT = "v9-ecosystem-signals";

describe("backfill pure planner", () => {
  it("maps priorities to tier labels and detects missing priority column errors", () => {
    expect(tierLabelForPriority(0)).toBe("urgent");
    expect(tierLabelForPriority(10)).toBe("T0");
    expect(tierLabelForPriority(120)).toBe("T1");
    expect(tierLabelForPriority(205)).toBe("T2");
    expect(tierLabelForPriority(310)).toBe("T3");
    expect(tierLabelForPriority(450)).toBe("T4");
    expect(tierLabelForPriority(1000)).toBe("T5");
    expect(tierLabelForPriority(null)).toBe("T5");

    expect(
      isMissingPriorityColumnError({ code: "42703", message: 'column "priority" does not exist' }),
    ).toBe(true);
    expect(
      isMissingPriorityColumnError({
        code: "PGRST204",
        message: "Could not find the 'priority' column",
      }),
    ).toBe(true);
    expect(
      isMissingPriorityColumnError({ code: "42703", message: 'column "other" does not exist' }),
    ).toBe(false);
  });

  it("checks current-and-complete lookups strictly", () => {
    expect(
      isLookupCurrentAndComplete(
        { incomplete: false, score: 15, method_version: CURRENT },
        CURRENT,
      ),
    ).toBe(true);
    expect(
      isLookupCurrentAndComplete(
        { incomplete: false, score: 15, method_version: "v8-hygiene-kev" },
        CURRENT,
      ),
    ).toBe(false);
    expect(
      isLookupCurrentAndComplete(
        { incomplete: true, score: null, method_version: CURRENT },
        CURRENT,
      ),
    ).toBe(false);
    expect(
      isLookupCurrentAndComplete(
        { incomplete: false, score: null, method_version: CURRENT },
        CURRENT,
      ),
    ).toBe(false);
  });

  it("builds deduplicated T0..T5 universe, splits buckets A/B, computes credits/USD/days, and is idempotent on double run", () => {
    const initialQueue: BackfillQueueInput[] = [
      // T0 stale already queued at default priority=100 -> lowerPriority to 10
      {
        domain: "t0-home.test",
        company_name: "Home Co",
        status: "queued",
        attempts: 0,
        last_error: null,
        priority: 100,
        created_at: "2026-12-03T00:00:00Z",
        updated_at: "2026-12-03T00:00:00Z",
      },
      // T5 failed with max_attempts pre-deploy -> resetFailed once
      {
        domain: "predeploy-timeout.test",
        company_name: "Timeout Co",
        status: "failed",
        attempts: 3,
        last_error: "max_attempts",
        priority: 100,
        created_at: "2026-12-04T00:00:00Z",
        updated_at: "2026-12-05T00:00:00Z",
      },
      // T5 failed with non-retryable error -> skipFailed
      {
        domain: "perm-fail.test",
        company_name: "Perm Fail",
        status: "failed",
        attempts: 1,
        last_error: "not_found",
        priority: 100,
        created_at: "2026-12-04T00:00:00Z",
        updated_at: "2026-12-05T00:00:00Z",
      },
      // Urgent hack queued at priority 0 -> keep untouched
      {
        domain: "urgent-hack.test",
        company_name: "Urgent Co",
        status: "queued",
        attempts: 0,
        last_error: null,
        priority: 0,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
      },
      // Already done -> requeueDone because lookup is old method
      {
        domain: "done-stale.test",
        company_name: "Done Stale",
        status: "done",
        attempts: 1,
        last_error: null,
        priority: 100,
        created_at: "2026-12-02T00:00:00Z",
        updated_at: "2026-12-02T00:00:00Z",
      },
    ];

    const input = {
      lookups: [
        {
          domain: "current-ok.test",
          name: "Current OK",
          score: 12,
          incomplete: false,
          scored_at: "2026-12-10T12:00:00Z",
          created_at: "2026-12-10T12:00:00Z",
          method_version: CURRENT,
        },
        {
          domain: "t0-home.test",
          name: "Home Co",
          score: 25,
          incomplete: false,
          scored_at: "2026-12-08T00:00:00Z",
          created_at: "2026-12-08T00:00:00Z",
          method_version: "v8-hygiene-kev",
        },
        {
          domain: "done-stale.test",
          name: "Done Stale",
          score: 40,
          incomplete: false,
          scored_at: "2026-12-01T00:00:00Z",
          created_at: "2026-12-01T00:00:00Z",
          method_version: null,
        },
        {
          domain: "t1-board.test",
          name: "Board Co",
          score: null,
          incomplete: true,
          scored_at: "2026-12-03T00:00:00Z",
          created_at: "2026-12-03T00:00:00Z",
          method_version: CURRENT,
        },
      ],
      scoreQueue: initialQueue,
      brandLogos: [
        { domain: "logo-old.test", fetched_at: "2026-12-01T00:00:00Z" },
        { domain: "logo-new.test", fetched_at: "2026-12-09T00:00:00Z" },
      ],
      feedItems: [{ domain: "feed-only.test", company_name: "Feed Only Inc" }],
      homepageDomains: ["current-ok.test", "t0-home.test"],
      leaderboardDomains: ["t0-home.test", "t1-board.test"],
      currentMethodVersion: CURRENT,
      dailyCap: 500,
      resetFailedBeforeIso: "2026-12-10T21:00:00.000Z",
      alreadyResetMaxAttempts: false,
      aiLabs: [{ rank: 1, company: "AI Lab 1", domain: "ailab1.test", meta: "Frontier" }],
      ycCompanies: [{ rank: 2, company: "YC 2", domain: "yc2.test", meta: "W20" }],
      fortune500: [{ rank: 3, company: "F500 3", domain: "f500-3.test", meta: "Tech" }],
    };

    const plan1 = buildBackfillPlan(input);

    // Total = 12 eligible domains (current-ok.test is excluded)
    expect(plan1.total).toBe(12);
    expect(plan1.bucketA).toBe(3); // t0-home, done-stale, t1-board (incomplete!)
    expect(plan1.bucketB).toBe(9); // predeploy-timeout, perm-fail, urgent-hack, ailab1, yc2, f500-3, logo-old, logo-new, feed-only
    expect(plan1.estimatedCredits).toBe(264);
    expect(plan1.estimatedUsd).toEqual({ low: 0.16, high: 0.4 });
    expect(plan1.daysAtCap).toBe(1);
    expect(Object.keys(plan1.tiers)).toEqual([...BACKFILL_TIERS]);

    expect(plan1.items.some((i) => i.domain === "current-ok.test")).toBe(false);
    expect(plan1.items.find((i) => i.domain === "t0-home.test")).toMatchObject({
      tier: "T0",
      bucket: "A",
      priority: 10,
      action: "lowerPriority",
    });
    expect(plan1.items.find((i) => i.domain === "t1-board.test")).toMatchObject({
      tier: "T1",
      bucket: "A",
      priority: 100,
      action: "insert",
    });
    expect(plan1.items.find((i) => i.domain === "ailab1.test")).toMatchObject({
      tier: "T2",
      bucket: "B",
      priority: 201,
    });
    expect(plan1.items.find((i) => i.domain === "yc2.test")).toMatchObject({
      tier: "T3",
      bucket: "B",
      priority: 302,
    });
    expect(plan1.items.find((i) => i.domain === "f500-3.test")).toMatchObject({
      tier: "T4",
      bucket: "B",
      priority: 403,
    });
    expect(plan1.items.find((i) => i.domain === "urgent-hack.test")?.action).toBe("unchanged");
    expect(plan1.items.find((i) => i.domain === "predeploy-timeout.test")?.action).toBe(
      "resetFailed",
    );
    expect(plan1.items.find((i) => i.domain === "perm-fail.test")?.action).toBe("skipFailed");

    // Verify T5 ordering: Bucket A oldest first -> Bucket B oldest brand_logos.fetched_at -> feed-only (no fetched_at)
    const t5Order = plan1.items.filter((i) => i.tier === "T5").map((i) => i.domain);
    expect(t5Order).toEqual([
      "done-stale.test",
      "logo-old.test",
      "logo-new.test",
      "feed-only.test",
      "perm-fail.test",
      "predeploy-timeout.test",
      "urgent-hack.test",
    ]);

    // Apply plan1 to an in-memory queue and re-run buildBackfillPlan -> 0 mutations!
    const nextQueueMap = new Map(initialQueue.map((q) => [q.domain, { ...q }]));
    for (const item of plan1.items) {
      if (item.action === "insert") {
        nextQueueMap.set(item.domain, {
          domain: item.domain,
          company_name: item.companyName,
          status: "queued",
          attempts: 0,
          last_error: null,
          priority: item.priority,
          created_at: "2026-12-10T20:00:00Z",
          updated_at: "2026-12-10T20:00:00Z",
        });
      } else if (item.action === "requeueDone" || item.action === "resetFailed") {
        const cur = nextQueueMap.get(item.domain)!;
        nextQueueMap.set(item.domain, {
          ...cur,
          status: "queued",
          attempts: 0,
          last_error: null,
          priority: item.priority,
          updated_at: "2026-12-10T20:00:00Z",
        });
      } else if (item.action === "lowerPriority") {
        const cur = nextQueueMap.get(item.domain)!;
        nextQueueMap.set(item.domain, { ...cur, priority: item.priority });
      }
    }

    const plan2 = buildBackfillPlan({
      ...input,
      scoreQueue: [...nextQueueMap.values()],
      alreadyResetMaxAttempts: true,
    });
    expect(plan2.actions.insert).toBe(0);
    expect(plan2.actions.requeueDone).toBe(0);
    expect(plan2.actions.lowerPriority).toBe(0);
    expect(plan2.actions.resetFailed).toBe(0);
    expect(plan2.total).toBe(plan1.total);
    expect(plan2.tiers).toEqual(plan1.tiers);
  });
});
