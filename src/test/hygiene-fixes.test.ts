import { afterEach, describe, expect, it, vi } from "vitest";
import type { HygieneOfficialRecords } from "@/lib/hygiene";
import { buildHygieneRemediation } from "@/lib/hygiene-fixes";
import { clearLiveHygieneCacheForTest, runLiveHygieneAudit } from "@/lib/hygiene.server";

afterEach(() => {
  clearLiveHygieneCacheForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("buildHygieneRemediation", () => {
  it("marks all passing hygiene controls as pass with zero points lost and no fix snippets", () => {
    const perfect: HygieneOfficialRecords = {
      dmarc: { policy: "reject", raw: "v=DMARC1; p=reject" },
      spf: { policy: "strict", raw: "v=spf1 include:_spf.example -all" },
      caa: { count: 1, issuers: ["letsencrypt.org"] },
      dnssec: true,
      securityTxt: {
        status: "valid",
        expiresAt: "2028-01-01T00:00:00.000Z",
        hasContact: true,
        hasCanonical: true,
      },
    };

    const items = buildHygieneRemediation(
      "www.acme.test",
      perfect,
      new Date("2026-12-09T00:00:00Z"),
    );
    expect(items).toHaveLength(5);
    expect(items.every((item) => item.status === "pass")).toBe(true);
    expect(items.every((item) => item.pointsLost === 0)).toBe(true);
    expect(items.every((item) => item.snippet === undefined)).toBe(true);
  });

  it("emits exact point losses and copy-paste DNS/security.txt snippets for weak/missing records", () => {
    const weak: HygieneOfficialRecords = {
      dmarc: { policy: "none", raw: "v=DMARC1; p=none" },
      spf: { policy: "soft", raw: "v=spf1 include:_spf.google.com ~all" },
      caa: { count: 0, issuers: [] },
      dnssec: false,
      securityTxt: {
        status: "missing",
        expiresAt: null,
        hasContact: false,
        hasCanonical: false,
      },
    };

    const items = buildHygieneRemediation("acme.test", weak, new Date("2026-12-09T00:00:00Z"));
    const byKey = Object.fromEntries(items.map((item) => [item.check, item]));

    expect(byKey["DMARC"]?.status).toBe("fail");
    expect(byKey["DMARC"]?.pointsLost).toBe(25);
    expect(byKey["DMARC"]?.snippet).toContain('_dmarc.acme.test TXT "v=DMARC1; p=reject;');

    expect(byKey["SPF"]?.status).toBe("warn");
    expect(byKey["SPF"]?.pointsLost).toBe(8);
    expect(byKey["SPF"]?.snippet).toBe('acme.test TXT "v=spf1 include:_spf.google.com -all"');

    expect(byKey["security.txt"]?.status).toBe("fail");
    expect(byKey["security.txt"]?.pointsLost).toBe(15);
    expect(byKey["security.txt"]?.snippet).toContain("Contact: mailto:security@acme.test");
    expect(byKey["security.txt"]?.snippet).toContain("Expires: 2027-12-09T00:00:00Z");

    expect(byKey["CAA"]?.status).toBe("fail");
    expect(byKey["CAA"]?.pointsLost).toBe(15);
    expect(byKey["CAA"]?.snippet).toContain('acme.test CAA 0 issue "letsencrypt.org"');

    expect(byKey["DNSSEC"]?.status).toBe("fail");
    expect(byKey["DNSSEC"]?.pointsLost).toBe(10);
    expect(byKey["DNSSEC"]?.snippet).toBeUndefined();
  });
});

describe("runLiveHygieneAudit", () => {
  it("rejects invalid or internal domains without making network calls", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    expect(await runLiveHygieneAudit("localhost")).toMatchObject({
      ok: false,
      code: "invalid_domain",
    });
    expect(await runLiveHygieneAudit("127.0.0.1")).toMatchObject({
      ok: false,
      code: "invalid_domain",
    });
    expect(await runLiveHygieneAudit("not a domain")).toMatchObject({
      ok: false,
      code: "invalid_domain",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("caches valid DoH answers for 10m and does not cache all-null network failures", async () => {
    const fetchSuccess = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("_dmarc.acme.test")) {
        return Response.json({
          Status: 0,
          AD: true,
          Answer: [{ type: 16, data: '"v=DMARC1; p=reject"' }],
        });
      }
      if (url.includes("type=TXT")) {
        return Response.json({
          Status: 0,
          AD: true,
          Answer: [{ type: 16, data: '"v=spf1 ~all"' }],
        });
      }
      if (url.includes("type=CAA")) {
        return Response.json({ Status: 3, AD: false });
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchSuccess);

    const now = new Date("2026-12-09T00:00:00Z");
    const first = await runLiveHygieneAudit("https://www.acme.test/pricing", now);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.audit.domain).toBe("acme.test");
    expect(first.audit.cached).toBe(false);
    expect(first.audit.metric.score).toBe(38);
    expect(fetchSuccess).toHaveBeenCalledTimes(4);

    const second = await runLiveHygieneAudit("acme.test", new Date("2026-12-09T00:05:00Z"));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.audit.cached).toBe(true);
    expect(fetchSuccess).toHaveBeenCalledTimes(4);

    clearLiveHygieneCacheForTest();
    const fetchFail = vi.fn(async () => {
      throw new Error("DoH unreachable");
    });
    vi.stubGlobal("fetch", fetchFail);

    const offline = await runLiveHygieneAudit("down.test", now);
    expect(offline.ok).toBe(true);
    if (!offline.ok) return;
    expect(offline.audit.metric.noData).toBe(true);
    const callCountAfterFirst = fetchFail.mock.calls.length;

    const retry = await runLiveHygieneAudit("down.test", new Date("2026-12-09T00:01:00Z"));
    expect(retry.ok).toBe(true);
    expect(fetchFail.mock.calls.length).toBeGreaterThan(callCountAfterFirst);
  });
});
