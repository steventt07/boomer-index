import { clearAllServerCachesForTest, invalidateServerCaches } from "@/lib/server-cache";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DotKey } from "@/components/heat/strip";
import type { BoomerResult } from "@/lib/scoring";

const state = vi.hoisted(() => ({
  running: 0,
  most: 0,
  asked: [] as string[],
  fail: false,
  changed: "",
}));

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/leaderboard.server", () => ({
  readCachedLookupsBatch: async (domains: string[]) => {
    state.running += 1;
    state.most = Math.max(state.most, state.running);
    state.asked.push(...domains);
    await new Promise((done) => setTimeout(done, 2));
    state.running -= 1;
    if (state.fail) throw new Error("down");
    return new Map(
      domains.map((domain) => [
        domain,
        {
          company: { name: domain, domain, logo: null },
          score: domain.startsWith("none") ? null : 10,
          incomplete: false,
          researchedAt: "2026-12-20T00:00:00Z",
          pendingBreachAlert:
            domain.startsWith("open") || domain === state.changed
              ? {
                  headline: `${domain} confirms data breach`,
                  date: "2026-12-01",
                  sourceLabel: "News",
                  sourceUrl: `https://news.example/${domain}`,
                }
              : null,
          metrics: [],
        } as unknown as BoomerResult,
      ]),
    );
  },
}));

const domains = Array.from({ length: 691 }, (_, i) =>
  i % 7 === 0 ? `open${i}.com` : i % 11 === 0 ? `none${i}.com` : `ok${i}.com`,
);

describe("which companies are still being checked", () => {
  beforeEach(() => clearAllServerCachesForTest());
  beforeEach(() =>
    Object.assign(state, { running: 0, most: 0, asked: [], fail: false, changed: "" }),
  );

  it("reads every report once, a few batches at a time", async () => {
    const { readReportFlags } = await import("@/lib/scored-companies.server");
    const flags = await readReportFlags(domains);
    expect(state.asked.sort()).toEqual([...domains].sort());
    expect(state.most).toBe(3);
    expect(flags.pending.sort()).toEqual(domains.filter((d) => d.startsWith("open")).sort());
    expect(flags.thin).toHaveLength(domains.filter((d) => !d.startsWith("none")).length);
  });

  it("only rechecks the changed domain on a local write", async () => {
    const { readReportFlags } = await import("@/lib/scored-companies.server");
    await readReportFlags(["ok1.com", "ok2.com"]);
    state.asked = [];
    invalidateServerCaches({ scopes: ["report-flag"], key: "ok1.com" });
    await readReportFlags(["ok1.com", "ok2.com"]);
    expect(state.asked).toEqual(["ok1.com"]);
  });
  it("replaces one domain's level immediately after pending and resolved revisions", async () => {
    const { readReportFlags } = await import("@/lib/scored-companies.server");
    const input = ["ok1.com", "ok2.com"];
    const rev = new Map<string, string>();
    const read = () => readReportFlags(input, (d) => rev.get(d) ?? "initial");
    expect((await read()).pending).toEqual([]);
    state.asked = [];
    state.changed = "ok1.com";
    rev.set("ok1.com", "second");
    expect((await read()).pending).toEqual(["ok1.com"]);
    expect(state.asked).toEqual(["ok1.com"]);
    state.asked = [];
    state.changed = "";
    rev.set("ok1.com", "third");
    expect((await read()).pending).toEqual([]);
    expect(state.asked).toEqual(["ok1.com"]);
  });
  it("fails as a whole, so a gap is never taken for a finished check", async () => {
    const { readReportFlags } = await import("@/lib/scored-companies.server");
    state.fail = true;
    await expect(readReportFlags(domains)).rejects.toThrow("down");
  });

  it.each([
    ["while it waits", null, false, /Finding the ones/],
    ["when it can’t tell", null, true, /We can’t show which ones/],
    ["once it knows", { pending: ["a.com"], thin: [] }, false, /dashed ring.*under review/],
  ])("says so %s", (_, flags, failed, words) => {
    const { container } = render(<DotKey flags={flags} failed={failed} />);
    const shown = container.querySelectorAll("[data-on]");
    expect(shown).toHaveLength(1);
    expect(shown[0]!.textContent).toMatch(words);
  });

  it("says nothing when every report has been checked", () => {
    const { container } = render(<DotKey flags={{ pending: [], thin: [] }} failed={false} />);
    expect(container.querySelector("[data-on]")).toBeNull();
    expect(screen.queryByText(/Finding/)).not.toBeNull();
  });
});
