import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CveOfficialRecord } from "../lib/scoring";

const mocks = vi.hoisted(() => ({ fetchCsaf: vi.fn(), catalog: vi.fn(), candidates: vi.fn(), parse: vi.fn(), makeRecord: vi.fn() }));
vi.mock("../lib/csaf.server", () => ({ fetchCsaf: mocks.fetchCsaf }));
vi.mock("../lib/cisa.server", () => ({ loadCisaCatalog: mocks.catalog }));
vi.mock("../lib/official-records", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/official-records")>(),
  selectOfficialCveCandidates: mocks.candidates,
  parseCveOrg: mocks.parse,
  makeCveOfficialRecord: mocks.makeRecord,
}));
import { fetchOfficialRecords } from "../lib/official-records.server";
import { buildScore } from "../lib/scoring";

const NOW = Date.UTC(2026, 11, 5);
const record = (id: string, days: number | null, source: "timeline" | "csaf-advisory" = "timeline"): CveOfficialRecord => ({
  id, published: "2026-01-01T00:00:00.000Z", sourceUrl: `https://www.cve.org/CVERecord?id=${id}`, kev: false,
  fixDate: days === null ? null : new Date(Date.UTC(2026, 0, 1 + days)).toISOString(), daysToFix: days,
  fixSource: days === null ? null : source, fixSourceUrl: days === null ? null : `https://vendor.example/${id}.json`,
});
const summary = { providerUrl: "https://vendor.example/provider-metadata.json", publisher: "Vendor", advisoriesRead: 3, datedFixes: 3, advisoryUrls: ["https://vendor.example/advisory.json"] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.catalog.mockResolvedValue(null);
  mocks.candidates.mockReturnValue([]);
  mocks.fetchCsaf.mockResolvedValue(null);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
});
afterEach(() => vi.unstubAllGlobals());

describe("CSAF official records wiring", () => {
  it("leaves records and scores unchanged on absent or failed CSAF reads", async () => {
    const baseline = await fetchOfficialRecords("csaf-neutral.example", NOW);
    expect(baseline).toEqual({ nvd: null, sec: null, kev: null, cves: [] });
    mocks.fetchCsaf.mockRejectedValue(new Error("timeout"));
    const failed = await fetchOfficialRecords("csaf-neutral.example", NOW);
    expect(failed).toEqual(baseline);
    expect(buildScore({}, [], NOW, failed)).toEqual(buildScore({}, [], NOW, baseline));
  });

  it("keeps existing dated evidence and adds CSAF fixes where no dated evidence exists", async () => {
    const dated = record("CVE-2026-1001", 40);
    const undated = record("CVE-2026-1002", null);
    mocks.candidates.mockReturnValue([dated, undated].map((item) => ({ id: item.id, published: item.published, kev: false })));
    mocks.parse.mockImplementation((_json: unknown, id: string) => ({
      id, timelineFix: { date: "2026-02-01", source: "timeline", sourceUrl: "https://vendor.example/timeline" },
    }));
    mocks.makeRecord.mockImplementation((parsed: { id: string }) => parsed.id === dated.id ? dated : undated);
    const fixes = [record(dated.id, 0, "csaf-advisory"), record(undated.id, 10, "csaf-advisory"), record("CVE-2026-1003", 20, "csaf-advisory")];
    mocks.fetchCsaf.mockResolvedValue({ fixes, summary });
    const official = await fetchOfficialRecords("csaf-precedence.example", NOW);
    expect(official.cves).toEqual([dated, undated, fixes[1], fixes[2]]);
    expect(official.cves?.filter((item) => item.id === dated.id)).toEqual([dated]);
    expect(official.csaf).toEqual(summary);
    const metric = buildScore({}, [], NOW, official).metrics.find((item) => item.key === "vulnerabilities");
    expect(metric?.noData).toBe(false);
    expect(metric?.score).toBe(10);
    expect(metric?.signals.some((signal) => signal.text === "CVE-2026-1002: no dated fix record found")).toBe(false);
    expect(metric?.signals.find((signal) => signal.sourceUrl === summary.providerUrl)?.moreSources).toEqual(summary.advisoryUrls);
  });

  it("starts CSAF before the existing official reads finish", async () => {
    let release: ((value: null) => void) | undefined;
    mocks.catalog.mockImplementation(() => new Promise<null>((resolve) => { release = resolve; }));
    const pending = fetchOfficialRecords("csaf-parallel.example", NOW);
    expect(mocks.fetchCsaf).toHaveBeenCalledWith("csaf-parallel.example", NOW);
    expect(mocks.catalog).toHaveBeenCalledTimes(1);
    if (!release) throw new Error("Expected pending official read");
    release(null);
    expect(await pending).not.toHaveProperty("csaf");
  });
});