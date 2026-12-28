import { webcrypto } from "node:crypto";
import { maintainAnalysisProjection } from "@/lib/analysis-maintenance.server";
import { decodeProjection } from "@/lib/analysis-projection.server";
import {
  readAnalysisInputs,
  readAnalysisRanks,
  readCachedLookup,
  readLeaderboard,
} from "@/lib/leaderboard.server";
import { maintainWorkerReadCache } from "@/lib/worker-cache-maintenance.server";
import { verifiedLookup, workerSlot } from "@/lib/worker-read-cache.server";
import {
  getCachedCompanyLookup,
  getCachedSubprocessors,
  getPublicLeaderboard,
} from "@/lib/cached-reads.server";
import { analyzeCompanies, readAnalysisSnapshot } from "@/lib/public-analysis.server";
import { readSubprocessors, readSubprocessorsBatch } from "@/lib/subprocessors.server";
import { clearAllServerCachesForTest } from "@/lib/server-cache";
import { readdirSync, readFileSync } from "node:fs";
import type postgres from "postgres";
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import { addressToken, forgetOldAddresses } from "@/lib/address-retention.server";
import { saveFeedback } from "@/lib/feedback.server";
import { reserveVisitor } from "@/lib/lookup-guard.server";
import { readJobStatus } from "@/lib/job-status.server";
import {
  readAnalysisHistory,
  readBiggestMovers,
  readCompositeHistory,
  runDailyHistorySnapshot,
} from "@/lib/history.server";
import { stopAutoScoreForDay, canStartPaidBatch } from "@/lib/provider-pause.server";
import { ADDRESS_DAYS } from "@/lib/visitor-data";
import { readClosedHistory } from "@/lib/history-aggregate.server";
import { CURRENT_METHOD_VERSION, finishCompositeSeries, biggestMovers } from "@/lib/history";

// Only called inside the disposable Docker suite, after the managed migrations.
export function describeOperations(connect: () => ReturnType<typeof postgres>) {
  describe("Service-role database safeguards", () => {
    beforeAll(async () => {
      const sql = connect();
      for (const file of readdirSync("drizzle/migrations")
        .filter((name) => name.endsWith(".sql"))
        .sort()) {
        await sql.unsafe(readFileSync("drizzle/migrations/" + file, "utf8"));
      }
      await sql`select pg_notify('pgrst','reload schema')`;
      await vi.waitFor(
        async () => expect((await db.from("lookup_log").select("id").limit(1)).error).toBeNull(),
        { timeout: 15_000, interval: 200 },
      );
    }, 30_000);
    beforeEach(() => {
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-fictional-key");
      vi.stubEnv("CONTEXT_DEV_API_KEY", undefined);
      vi.stubEnv("AUTO_SCORE_DAILY_CAP", "3");
      vi.stubEnv("TRUST_FORWARDED_IP", "0");
    });
    afterEach(() => vi.unstubAllEnvs());
    const address = "192.0.2.10";
    it.each(["hour", "day"])(
      "reserves exactly one remaining %s slot across concurrent visitors",
      async (window) => {
        const sql = connect();
        const token = addressToken(address, "lookup");
        await sql`truncate public.lookup_log`;
        if (window === "hour")
          await sql`insert into public.lookup_log(ip) select ${token} from generate_series(1,4)`;
        else
          await sql`insert into public.lookup_log(ip) select 'fixture' from generate_series(1,199)`;
        const decisions = await Promise.all(
          Array.from({ length: 6 }, () => reserveVisitor(db, address)),
        );
        expect(decisions.filter((result) => !result)).toHaveLength(1);
        expect(await reserveVisitor(db, address)).toMatchObject({ code: "rate_limited" });
        const saved = await sql`select ip from public.lookup_log`;
        expect(saved).toHaveLength(window === "hour" ? 5 : 200);
        expect(saved.some((row) => row["ip"] === address)).toBe(false);
        expect(saved.some((row) => row["ip"] === token)).toBe(true);
      },
    );
    it("expires old lookup counters and clears only the address field on feedback", async () => {
      const sql = connect();
      await sql`truncate public.lookup_log`;
      const before = new Date(Date.now() - (ADDRESS_DAYS + 1) * 86400000);
      await sql`insert into public.lookup_log(ip,created_at) values (${address},${before}),('current',now())`;
      expect(await saveFeedback("Keep the idea", "person@example.test", address)).toEqual({
        ok: true,
      });
      const [feedback] = await sql`select ip from public.feedback`;
      expect(feedback?.["ip"]).toBe(addressToken(address, "feedback"));
      expect(feedback?.["ip"]).not.toBe(addressToken(address, "lookup"));
      await sql`update public.feedback set created_at=${before}`;
      expect(await forgetOldAddresses(db)).toBe("cleared");
      expect(await forgetOldAddresses(db)).toBe("skipped");
      expect(await sql`select ip from public.lookup_log`).toEqual([{ ip: "current" }]);
      expect(await sql`select ip,email,message from public.feedback`).toEqual([
        { ip: null, email: "person@example.test", message: "Keep the idea" },
      ]);
      const [role] =
        await sql`select has_function_privilege('anon','public.acquire_job_lease(text,uuid,integer)','EXECUTE') as can_lock,
      has_function_privilege('authenticated','public.claim_auto_score_slot(date,integer)','EXECUTE') as can_claim`;
      expect(role).toEqual({ can_lock: false, can_claim: false });
      const [visibility] = await sql`select count(*) as open from pg_class
      where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity`;
      expect(Number(visibility?.["open"])).toBe(0);
      for (const role of ["anon", "authenticated"]) {
        await sql.begin(async (tx) => {
          await tx.unsafe("set local role " + role);
          expect(await tx`select message from public.feedback`).toHaveLength(0);
          expect(await tx`select ip from public.lookup_log`).toHaveLength(0);
        });
      }
    });
    it("pauses subsequent provider work without preventing the daily history lease", async () => {
      const sql = connect();
      const day = new Date().toISOString().slice(0, 10);
      const slots = await Promise.all(
        Array.from({ length: 6 }, () => db.rpc("claim_auto_score_slot", { p_day: day, p_cap: 3 })),
      );
      expect(slots.filter((r) => r.data === true)).toHaveLength(3);
      await stopAutoScoreForDay(db, "fixture quota");
      expect((await db.rpc("claim_auto_score_slot", { p_day: day, p_cap: 1000 })).data).toBe(false);
      expect(await canStartPaidBatch(db, Date.now() + 60000, 5000)).toBe(false);
      const domain = "fixture.example";
      const saved = {
        company: { domain, name: "Fixture", logo: null },
        methodVersion: "v9-ecosystem-signals",
        metrics: [],
        score: 18,
        incomplete: false,
      };
      await sql`insert into public.lookups (domain,result) values (${domain},${sql.json(saved)})`;
      const daily = await Promise.all([runDailyHistorySnapshot(), runDailyHistorySnapshot()]);
      expect(daily.filter((summary) => summary.ran)).toHaveLength(1);
      expect((await runDailyHistorySnapshot()).ran).toBe(false);
      expect(await sql`select method_version,restated,score from public.score_history`).toEqual([
        { method_version: saved.methodVersion, restated: false, score: 18 },
      ]);
      await sql`insert into public.score_queue(domain,company_name,status,last_error,created_at,updated_at) values
     ('queue.example','Sensitive','queued',null,now()-interval '2 hours',now()),
     ('stuck.example','Sensitive','running',null,now(),now()-interval '1 hour'),
     ('failed.example','Sensitive','failed','save_failed',now(),now())`;
      const result = await readJobStatus(db);
      expect(result).toMatchObject({
        ok: true,
        history: { completeToday: true },
        queue: { stuckRunning: 1, failedSaves: 1 },
        automaticScoring: { claimed: 3, cap: 3, providerConfigured: false, remaining: 0 },
        usesForwardedIp: false,
      });
      expect(result.cleanup.lastSuccess).toBeTruthy();
      expect(result.queue.oldestQueuedSeconds).toBeGreaterThanOrEqual(7199);
      expect(result.automaticScoring.pausedAt).toBeTruthy();
      expect(JSON.stringify(result)).not.toMatch(
        /Sensitive|\.example|192\.0\.2|fixture quota|test-only/,
      );
    });
    it("groups scored days, respects gaps and switches to the cursor on a method reversal", async () => {
      const sql = connect();
      await sql`truncate public.score_history`;
      await sql`insert into public.score_history(domain,snapshot_date,score,method_version,restated,weights,source) values
        ('a.example','2026-01-01',40,'old',false,'{}','seed'),
        ('a.example','2026-01-11',20,'new',false,'{}','seed'),
        ('b.example','2026-01-01',60,'old',false,'{}','seed'),
        ('b.example','2026-01-02',null,'new',false,'{}','seed'),
        ('b.example','2026-01-12',90,'new',false,'{}','seed'),
        ('c.example','2026-01-12',30,'old',false,'{}','seed'),
        ('c.example','2026-01-13',30,'old',true,'{}','seed'),
        ('c.example','2026-01-14',99,'old',false,'{}','seed')`;
      const closed = await readClosedHistory(db, "2026-01-14");
      expect(closed).not.toBeNull();
      expect(finishCompositeSeries(closed!.totals)).toEqual([
        { date: "2026-01-01", n: 2, average: 50 },
        { date: "2026-01-11", n: 1, average: 20, restated: true },
        { date: "2026-01-12", n: 2, average: 60 },
        { date: "2026-01-13", n: 1, average: 30, restated: true },
      ]);
      expect(biggestMovers(closed!.byDomain)).toEqual([
        {
          domain: "b.example",
          from: "2026-01-01",
          to: "2026-01-12",
          delta: 30,
          methodChange: true,
        },
        {
          domain: "a.example",
          from: "2026-01-01",
          to: "2026-01-11",
          delta: -20,
          methodChange: true,
        },
      ]);
      await sql`insert into public.score_history(domain,snapshot_date,score,method_version,weights,source)
        values ('a.example','2026-01-13',55,'old','{}','seed')`;
      expect(await readClosedHistory(db, "2026-01-14")).toBeNull();
    });
    it("reuses a verified export only while every row and the active incident feed match", async () => {
      const sql = connect();
      const day = new Date().toISOString().slice(0, 10);
      const time = day + "T00:00:00Z";
      // Include a second PostgREST page and correct a row on that page without a rescore.
      await sql`insert into public.lookups(domain,name,score,incomplete,scored_at,result)
         select domain,domain,i%101,false,${time},jsonb_build_object(
          'company',jsonb_build_object('domain',domain,'name',domain),
          'score',i%101,'rawScore',i%101,'methodVersion',${CURRENT_METHOD_VERSION}::text,
          'researchedAt',${time}::text,'incomplete',false,'metrics','[]'::jsonb)
         from (select i,'perf-'||lpad(i::text,4,'0')||'.example' as domain
              from generate_series(1,1001) as i) r`;
      // Both the original direct incident ledger and the trial-only fallback
      // affect the review. A present empty ledger wins over older trial reports.
      for (const [id, ledger] of [
        ["0001", false],
        ["0002", true],
      ] as const) {
        const domain = "perf-" + id + ".example";
        const event = {
          domain,
          id: domain,
          service: domain,
          basis: "report",
          status: "unknown",
          finding: "reported",
          role: "direct",
          reviewedOn: day,
          publishedOn: day,
          firstSeen: day,
          headline: "Company reports data breach",
          sources: ["https://news.example/" + id],
        };
        const addition = {
          _trial: {
            events: [event],
            latest: { at: time },
            observations: [{ internal: "never-select" }],
          },
          ...(ledger ? { _incidentLedger: [] } : {}),
          annualControl: { filedOn: day },
          rescoredAt: time,
          metrics: [{ key: "security", signals: [], score: 0, usedWeight: 0, noData: false }],
        };
        await sql`update public.lookups set result=result || ${sql.json(addition)}::jsonb where domain=${domain}`;
      }
      vi.stubGlobal("crypto", webcrypto);
      const original = globalThis.fetch;
      const capture = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation((input, init) => original(input, init));
      try {
        const first = await readAnalysisSnapshot();
        expect(first.rows).toHaveLength(1001);
        expect(first.rows.find((r) => r.domain === "perf-0001.example")).toMatchObject({
          review: "pending",
          limitedEvidence: true,
          rescoredAt: time,
          metrics: { security: { score: 0, weight: 0 } },
        });
        expect(first.rows.find((r) => r.domain === "perf-0002.example")?.review).toBe("clear");
        expect(JSON.stringify(first)).not.toContain("never-select");
        expect(first.revision).toMatch(/^[0-9a-f]{64}$/);
        await maintainAnalysisProjection();
        const [copy] = await sql`select id,revision,payload from public.analysis_snapshot_cache`;
        expect(copy?.["revision"]).toEqual(first.revision);
        expect(copy?.["id"]).toBe("current");
        expect(copy?.["payload"]).toMatch(/^gz1:/);
        const decoded = await decodeProjection(copy!["payload"]);
        expect(copy!["payload"].length).toBeLessThan(decoded.length / 2);
        expect(decoded).not.toContain("never-select");
        capture.mockClear();
        const cold = await readAnalysisSnapshot();
        expect(cold.rows).toEqual(first.rows);
        expect(cold.totalRanks).toBe(first.totalRanks);
        expect(cold.snapshot).toBe(first.snapshot);
        expect(capture.mock.calls).toHaveLength(4); // two version pages, news and one projection
        const selects = () =>
          capture.mock.calls
            .map(([input]) => new URL(input instanceof Request ? input.url : String(input)))
            .filter((url) => url.pathname.endsWith("/lookups"))
            .map((url) => url.searchParams.get("select"));
        expect(selects()).toEqual(["domain,revision:xmin", "domain,revision:xmin"]);
        expect(capture.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(
          true,
        );
        capture.mockClear();
        const verified = await readAnalysisSnapshot(first);
        expect(verified.rows).toBe(first.rows);
        expect(capture.mock.calls).toHaveLength(3);
        expect(selects()).toEqual(["domain,revision:xmin", "domain,revision:xmin"]);
        expect(capture.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(
          true,
        );
        const beforeEdit = await readAnalysisInputs(Date.parse(time));
        await sql`update public.lookups set name='Updated company' where domain='perf-1001.example'`;
        const afterEdit = await readAnalysisRanks(beforeEdit);
        expect(afterEdit.revision).not.toBe(beforeEdit.revision);
        expect(afterEdit.revision).toBe((await readAnalysisInputs(Date.parse(time))).revision);
        const changed = await readAnalysisSnapshot(verified);
        expect(changed.snapshot).not.toBe(verified.snapshot);
        expect((await readAnalysisSnapshot()).snapshot).toBe(changed.snapshot);
        await maintainAnalysisProjection();
        const [updated] = await sql`select revision from public.analysis_snapshot_cache`;
        expect(updated?.["revision"]).toEqual(changed.revision);
        expect(changed.rows.find((row) => row.domain === "perf-1001.example")?.name).toBe(
          "Updated company",
        );
        await sql`insert into public.feed_items(source,company_name,domain,headline,published_on,source_url)
          values ('news','Updated company','perf-1001.example','Updated company discloses data breach',
           ${day},'https://news.example/report')`;
        const affected = await readAnalysisSnapshot(changed);
        expect(affected.revision).not.toBe(changed.revision);
        expect((await readAnalysisSnapshot()).snapshot).toBe(affected.snapshot);
        expect(affected.rows).not.toBe(changed.rows);
        await sql`delete from public.feed_items where source_url='https://news.example/report'`;
        const removed = await readAnalysisSnapshot(affected);
        expect(removed.snapshot).toEqual(changed.snapshot);
        expect(removed.revision).toEqual(changed.revision);
      } finally {
        capture.mockRestore();
        vi.unstubAllGlobals();
        await sql`delete from public.lookups where domain like 'perf-%.example'`;
      }
    }, 30_000);
    it("keeps vendor evidence and linked scores identical on single and batched reads", async () => {
      const sql = connect();
      const domain = "vendor-check.example";
      const company = "buyer-check.example";
      const date = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
      const report = {
        company: { domain, name: "Narrow Vendor" },
        score: 0,
        rawScore: 0,
        incomplete: false,
        methodVersion: "legacy",
        metrics: [
          {
            key: "security",
            signals: [
              {
                text: "Disclosed incident (" + date + "): public record",
                sourceUrl: "https://vendor-check.example/news",
              },
            ],
          },
        ],
        _trial: { observations: ["private-test-data"] },
      };
      clearAllServerCachesForTest();
      try {
        await sql`insert into public.lookups(domain,name,score,incomplete,scored_at,result)
          values (${domain},'Narrow Vendor',0,false,now(),${sql.json(report)}::jsonb)`;
        await sql`insert into public.subprocessor_lists(domain,status,vendors)
          values (${company},'found',${sql.json([{ name: "Narrow Vendor LLC", key: "narrow vendor" }])}::jsonb)`;
        const single = await readSubprocessors(company);
        const batch = await readSubprocessorsBatch([domain, company, company]);
        expect(batch.size).toBe(2);
        expect(batch.get(company)).toEqual(single);
        expect(single.vendors[0]).toMatchObject({
          linked: { domain, name: "Narrow Vendor", score: 0, incomplete: false },
          recentBreach: true,
          hackSourceUrl: "https://vendor-check.example/news",
        });
        expect(JSON.stringify(single)).not.toContain("private-test-data");
        expect(batch.get(domain)).toMatchObject({ status: "pending", usedByCount: 1 });
      } finally {
        clearAllServerCachesForTest();
        await sql`delete from public.subprocessor_lists where domain=${company}`;
        await sql`delete from public.lookups where domain=${domain}`;
      }
    });
    it("keeps verified blocks and source generations service-only", async () => {
      const sql = connect();
      for (const role of ["anon", "authenticated", "service_role"]) {
        const [rights] = await sql`select
          has_table_privilege(${role},'public.worker_read_cache','select') as read,
          has_table_privilege(${role},'public.worker_read_cache','insert,update') as write,
          has_table_privilege(${role},'public.worker_read_cache','delete,truncate,trigger,references') as extra,
          has_table_privilege(${role},'public.verified_worker_read_cache','select') as verified,
          has_table_privilege(${role},'public.verified_worker_read_cache','insert,update,delete') as alter_view,
          has_function_privilege(${role},'public.worker_cache_revision(text)','execute') as execute`;
        const admin = role === "service_role";
        expect(rights).toEqual({
          read: admin,
          write: admin,
          extra: false,
          verified: admin,
          alter_view: false,
          execute: admin,
        });
      }
      expect(
        (await sql`select public.worker_cache_revision('unsupported') as value`)[0]?.["value"],
      ).toBeNull();
    });
    it("tracks the exact keys and dates in a shared-cache revision even within one transaction", async () => {
      const sql = connect();
      await sql.begin(async (tx) => {
        const revisions = async () => {
          const [row] = await tx`select
            public.worker_cache_revision('analysis') as analysis,
            public.worker_cache_revision('company') as company,
            public.worker_cache_revision('history') as history`;
          return row!;
        };
        const start = await revisions();
        for (const value of Object.values(start)) expect(value).toMatch(/^[a-f0-9]{64}$/);

        // The transaction ID is identical for all these changes. Text keys can
        // include the framing characters, and the date is part of a history key.
        const domain = "revision-check.example";
        const note = "Δ:1;2:3";
        await tx`insert into public.methodology_annotations(key,effective_at,title,description,impacts)
          values(${note}, now(),'Cache check','Only used by this test','[]'::jsonb)`;
        const annotated = await revisions();
        expect(annotated["history"]).not.toEqual(start["history"]);
        expect(annotated["analysis"]).toBe(start["analysis"]);
        expect(annotated["company"]).toBe(start["company"]);
        await tx`update public.methodology_annotations set key=${note + ";"} where key=${note}`;
        const renamed = await revisions();
        expect(renamed["history"]).not.toEqual(annotated["history"]);
        await tx`delete from public.methodology_annotations where key=${note + ";"}`;
        expect(await revisions()).toEqual(start);

        await tx`insert into public.score_history(domain,snapshot_date,score,method_version,weights,source)
          values(${domain}, date '2026-01-01', 10, 'first', '{}'::jsonb, 'seed')`;
        const dated = await revisions();
        expect(dated["history"]).not.toEqual(start["history"]);
        await tx`update public.score_history set snapshot_date=date '2026-01-02' where domain=${domain}`;
        const moved = await revisions();
        expect(moved["history"]).not.toEqual(dated["history"]);
        expect(moved["analysis"]).toBe(start["analysis"]);
        expect(moved["company"]).toBe(start["company"]);
        await tx`delete from public.score_history where domain=${domain}`;

        await tx`insert into public.brand_logos(domain) values(${domain})`;
        const logo = await revisions();
        expect(logo["company"]).not.toEqual(start["company"]);
        expect(logo["analysis"]).toBe(start["analysis"]);
        expect(logo["history"]).toBe(start["history"]);
        await tx`delete from public.brand_logos where domain=${domain}`;
        expect(await revisions()).toEqual(start);
      });
    });
    it("serves independent cold readers from one verified block per family, and rejects changes even with equal scores", async () => {
      const sql = connect();
      const domain = "cache-1.example";
      const today = new Date().toISOString().slice(0, 10);
      const time = today + "T00:00:00.000Z";
      const refresh = () => maintainWorkerReadCache(Date.now() + 60_000);
      const fresh = async () => {
        clearAllServerCachesForTest();
        await new Promise((resolve) => setTimeout(resolve, 4));
      };
      vi.stubGlobal("crypto", webcrypto);
      vi.stubGlobal("__BOOMER_ANALYSIS_BUILD__", "a".repeat(64));
      const native = globalThis.fetch;
      const reads: string[] = [];
      let changeOnCheck = 0;
      const capture = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        reads.push((init?.method ?? "GET") + " " + url.pathname);
        if (
          changeOnCheck &&
          url.pathname.endsWith("/rpc/worker_cache_revision") &&
          url.searchParams.get("p_bucket") === "company" &&
          --changeOnCheck === 0
        ) {
          await sql`update public.lookups set name='Concurrent correction' where domain=${domain}`;
        }
        return native(input, init);
      });
      const visible = async () =>
        (
          await sql`select bucket from public.verified_worker_read_cache where slot=0 order by bucket`
        ).map((r) => r["bucket"]);
      const stable = (value: unknown) =>
        JSON.parse(JSON.stringify(value, (k, v) => (k === "asOf" ? undefined : v)));
      try {
        await sql`truncate public.lookups,public.worker_read_cache,public.analysis_snapshot_cache,public.subprocessor_lists,public.score_history cascade`;
        await sql`insert into public.lookups(domain,name,score,incomplete,scored_at,result)
          select domain,'Example '||i,i%5,false,${time},jsonb_build_object(
           'company',jsonb_build_object('domain',domain,'name','Example '||i),
           'score',i%5,'rawScore',i%5,'methodVersion',${CURRENT_METHOD_VERSION}::text,
           'researchedAt',${time}::text,'incomplete',false,'metrics','[]'::jsonb,
           '_trial',jsonb_build_object('observations','never-return-archive','latest',jsonb_build_object('at',${time}::text)))
          from (select i,'cache-'||i||'.example' as domain from generate_series(1,105) as i) r`;
        await sql`insert into public.subprocessor_lists(domain,status,vendors) values
          (${domain},'found','[{"name":"Example 2","key":"example 2"}]'::jsonb)`;
        await sql`insert into public.score_history(domain,snapshot_date,score,method_version,weights,source)
          select domain,${today}::date-i,case when i=3 then null else i end,'earlier','{}'::jsonb,'seed'
          from public.lookups cross join generate_series(1,12) as i`;
        await sql`insert into public.methodology_annotations(key,effective_at,title,description,impacts)
          values('earlier',${time},'Early','First method','[{"domain":"never-return-archive","before":1,"after":2}]'::jsonb)`;
        await fresh();
        const baseline = await readAnalysisSnapshot();
        const company = await readCachedLookup(domain);
        const vendors = await readSubprocessors(domain);
        const history = await readAnalysisHistory(domain);
        expect(history?.points).toHaveLength(13);
        expect(company.ok).toBe(true);
        expect(vendors.vendors[0]?.linked?.domain).toBe("cache-2.example");
        await refresh();
        expect(await visible()).toEqual(["analysis", "company", "history"]);
        expect(
          Number((await sql`select count(*) as n from public.worker_read_cache`)[0]?.["n"]),
        ).toBe(162);
        const [row] =
          await sql`select payload from public.worker_read_cache where bucket='company' and slot=${workerSlot("company", domain)}`;
        expect(await decodeProjection(row?.["payload"])).not.toContain("never-return-archive");
        reads.length = 0;
        await refresh();
        expect(reads.every((q) => q.startsWith("GET "))).toBe(true);
        for (let worker = 0; worker < 2; worker++) {
          await fresh();
          reads.length = 0;
          const first = await Promise.all(
            Array.from({ length: 50 }, () => getCachedCompanyLookup(domain)),
          );
          const [suppliers, result, points] = await Promise.all([
            getCachedSubprocessors(domain, false),
            analyzeCompanies({ limit: 3 }),
            readAnalysisHistory(domain),
          ]);
          expect(first.every((v) => v === first[0])).toBe(true);
          expect(stable(first[0])).toEqual(stable(company));
          expect(suppliers).toEqual(vendors);
          expect(result).toMatchObject({ snapshot: baseline.snapshot, total: 105 });
          expect(points).toEqual(history);
          expect(JSON.stringify([points, result, first[0], suppliers])).not.toContain(
            "never-return-archive",
          );
          expect(reads).toEqual(Array(3).fill("GET /verified_worker_read_cache"));
        }
        for (const sort of ["least", "most", "recent"] as const) {
          for (const industry of ["all", "Tech/Software"] as const) {
            const direct = await readLeaderboard(industry, 7, sort);
            reads.length = 0;
            expect(stable(await getPublicLeaderboard(industry, 7, sort))).toEqual(stable(direct));
            expect(reads.every((q) => q === "GET /verified_worker_read_cache")).toBe(true);
          }
        }
        await fresh();
        vi.stubGlobal("__BOOMER_ANALYSIS_BUILD__", "b".repeat(64));
        expect(await verifiedLookup(domain)).toBeNull();
        vi.stubGlobal("__BOOMER_ANALYSIS_BUILD__", "a".repeat(64));
        await fresh();
        await sql`update public.worker_read_cache set checksum=repeat('0',64) where bucket='company' and slot=${workerSlot("company", domain)}`;
        expect(await verifiedLookup(domain)).toBeNull();
        expect(stable(await getCachedCompanyLookup(domain))).toEqual(stable(company));
        await sql`update public.subprocessor_lists set vendors='[]'::jsonb where domain=${domain}`;
        expect(await visible()).toEqual(["analysis", "history"]);
        await sql`update public.score_history set score=30 where domain=${domain} and snapshot_date=${today}::date-3`;
        expect(await visible()).toEqual(["analysis"]);
        await sql`insert into public.feed_items(source,company_name,domain,headline,published_on,source_url)
           values ('news','Example 1',${domain},'Example 1 discloses incident',${today},'https://news.example/cache-test')`;
        expect(await visible()).toEqual([]);
        changeOnCheck = 2;
        await refresh();
        expect(changeOnCheck).toBe(0);
        expect(await visible()).toEqual(["history"]);
        await refresh();
        expect(await visible()).toEqual(["analysis", "company", "history"]);
        await fresh();
        expect((await getCachedSubprocessors(domain, false)).vendors).toHaveLength(0);
        expect((await readAnalysisHistory(domain))?.points.some((p) => p.score === 30)).toBe(true);
        await sql`update public.worker_read_cache set refreshed_at=now()-interval '1 day' where bucket='company'`;
        expect(await visible()).toEqual(["analysis", "history"]);
        await sql`update public.lookups set name='Unchanged score' where domain=${domain}`;
        expect(await visible()).toEqual([]);
      } finally {
        capture.mockRestore();
        vi.unstubAllGlobals();
        clearAllServerCachesForTest();
        await sql`delete from public.methodology_annotations where key='earlier'`;
        await sql`delete from public.feed_items where source_url='https://news.example/cache-test'`;
        await sql`truncate public.lookups,public.worker_read_cache,public.analysis_snapshot_cache,public.subprocessor_lists,public.score_history cascade`;
      }
    }, 30_000);
    it("groups the closed year and limits each refresh and daily snapshot to one day", async () => {
      const sql = connect();
      const today = new Date().toISOString().slice(0, 10);
      const tomorrow = new Date(Date.parse(today) + 86_400_000);
      // Only synthetic rows in the isolated database created by scripts/test-db.mjs.
      await sql`truncate public.score_history, public.lookups cascade`;
      await sql`insert into public.lookups(domain,result)
      select domain,jsonb_build_object('company',jsonb_build_object('domain',domain,'name',domain),
        'methodVersion','fixture-new','incomplete',false,'metrics','[]'::jsonb,'score',40)
      from (select 'co-'||lpad(i::text,4,'0')||'.example' as domain from generate_series(1,2100) as i) as names`;
      await sql`insert into public.score_history(domain,snapshot_date,score,method_version,weights,source)
      select domain, ${today}::date-d,
        case when domain<>'co-0001.example' then 40 when d=0 then 100 else 0 end,
        case when d>=180 then 'fixture-old' else 'fixture-new' end,'{}'::jsonb,'seed'
        from generate_series(0,364) as d cross join public.lookups`;
      await sql`analyze public.score_history`;
      let reads = 0,
        count = 0;
      const original = globalThis.fetch;
      const capture = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const response = await original(input, init);
        if (String(input).includes("/score_history?") && (init?.method ?? "GET") === "GET") {
          const range = response.headers.get("content-range") ?? "";
          const [, start, end] = /^(\d+)-(\d+)/.exec(range) ?? [];
          if (start && end) count += Number(end) - Number(start) + 1;
          reads++;
        }
        return response;
      });
      try {
        const started = performance.now();
        const [all, changes] = await Promise.all([readCompositeHistory(), readBiggestMovers()]);
        expect(all.series).toHaveLength(365);
        expect(all.series.every((row) => row.n === 2100 && row.average === 40)).toBe(true);
        expect(all.series.filter((row) => row.restated)).toHaveLength(1);
        expect(changes.movers).toMatchObject([{ domain: "co-0001.example", delta: 100 }]);
        expect({ count, reads }).toEqual({ count: 17164, reads: 23 });
        console.info("History cold load", {
          count,
          reads,
          ms: Math.round(performance.now() - started),
        });
        reads = count = 0;
        const time = Date.now();
        const now = vi.spyOn(Date, "now").mockReturnValue(time + 61000);
        try {
          expect((await readCompositeHistory()).series).toEqual(all.series);
        } finally {
          now.mockRestore();
        }
        expect({ count, reads }).toEqual({ count: 2100, reads: 3 });
        reads = count = 0;
        expect(await runDailyHistorySnapshot(tomorrow)).toEqual({
          inserted: 2100,
          skipped: 0,
          ran: true,
        });
        expect({ count, reads }).toEqual({ count: 2100, reads: 3 });
        expect((await runDailyHistorySnapshot(tomorrow)).ran).toBe(false);
      } finally {
        capture.mockRestore();
      }
    }, 240_000);
  });
}
