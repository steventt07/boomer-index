// Exercise the compiled Worker directly. No configurable endpoint or live credentials.
// A delayed synthetic database makes duplicate cold reads visible under contention.
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { workerFixture } from "./production-fixture.mjs";

// A slow machine may cross a refresh window (earliest at 20 seconds).
// Check each synthetic query separately so a refresh cannot hide duplicate reads.
const seen = new Map();
const premature = new Set();
let trackReads = false;
const worker = await workerFixture({
  readDelayMs: 5,
  onRead(url) {
    if (!trackReads) return;
    const now = Date.now();
    const previous = seen.get(url.href);
    if (previous !== undefined && now - previous < 20_000) premature.add(url.pathname);
    seen.set(url.href, now);
  },
});
const exportPath = "/api/public/v1/leaderboard?view=analysis";
const board = "/api/public/v1/leaderboard?limit=25";
const history = "/api/public/v1/score?view=history&domain=";
const score = "/api/public/v1/score?domain=";
const endpoint = "/api/public/mcp?mode=analysis";
let snapshot;
const reads = () => worker.dbRequests.length;

async function request(path, init) {
  const r = await worker.render(path, init);
  assert.equal(r.status, 200, path);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  return r.json();
}
async function call(id, name, args) {
  const body = await request(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  assert.equal(body.id, id);
  assert.ok(!body.error && !body.result.isError, name);
  assert.equal(body.result.content[0].text, JSON.stringify(body.result.structuredContent));
  return body.result.structuredContent;
}

async function measure(label, n, concurrency, fn) {
  const before = reads();
  const elapsed = [];
  let next = 0;
  const begin = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < n) {
        const index = next++;
        const start = performance.now();
        await fn(index);
        elapsed.push(performance.now() - start);
        // Real HTTP clients yield to I/O between responses. A loop of warm
        // cache hits must not starve the simulated database timers.
        if (next < n) await nextTurn();
      }
    }),
  );
  const duration = performance.now() - begin;
  elapsed.sort((a, b) => a - b);
  const ms = (q) => +elapsed[Math.ceil(q * n) - 1].toFixed(2);
  const queries = reads() - before;
  assert.equal(elapsed.length, n);
  console.log(
    JSON.stringify({
      label,
      requests: n,
      concurrency,
      reads: queries,
      peakConcurrentReads: worker.peakReads,
      validatedPerSecond: Math.round((n * 1000) / duration),
      p50ms: ms(0.5),
      p95ms: ms(0.95),
      p99ms: ms(0.99),
      durationMs: Math.round(duration),
    }),
  );
  return queries;
}

async function analysis(id) {
  const offset = (id * 17) % 590;
  const result =
    id % 2
      ? await call(id, "analyze_companies", { limit: 10, offset })
      : await request(exportPath + "&limit=10&offset=" + offset);
  assert.equal(result.paidCreditsUsed, 0);
  assert.equal(result.offset, offset);
  assert.equal(result.companies.length, 10);
  assert.equal(result.summary.count, 599);
  assert.equal(result.total, 599);
  assert.equal(result.nextOffset, offset === 589 ? null : offset + 10);
  assert.match(result.snapshot, /^[0-9a-f]{64}$/);
  snapshot ??= result.snapshot;
  assert.equal(result.snapshot, snapshot);
  for (const [i, row] of result.companies.entries()) {
    assert.ok(row.rank > 0 && row.rank <= result.totalRanks);
    assert.equal(Object.keys(row.metrics).length, 8);
    assert.equal(row.metrics.security.score, row.rawScore);
    assert.equal(row.metrics.aiNative.score, null);
    if (i > 0) {
      const prev = result.companies[i - 1];
      assert.ok(row.score >= prev.score);
      assert.equal(row.rank, prev.rank + Number(row.score > prev.score));
    }
  }
}

async function mixed(id) {
  // Rotate the traffic across enough companies to catch accidental cross-key reuse.
  const domain = "fixture" + (2 + ((Math.floor(id / 8) * 17) % 597)) + ".example";
  const kind = id % 8;
  if (kind < 4) return analysis(id);
  if (kind < 6) {
    const data =
      kind === 4
        ? await request(score + domain)
        : await call(id, "lookup_company_score", { domain });
    assert.equal(data.canonicalDomain, domain);
    assert.equal(data.result.company.domain, domain);
    assert.equal(data.reviewUnknown, false);
    assert.equal(data.result.scoreBasis, "percentile");
    assert.equal(data.result.rankPool.size, 599);
    assert.ok(data.result.rankPool.rank > 0);
    assert.ok(Number.isFinite(Date.parse(data.result.rankPool.asOf)));
    return;
  }
  const data =
    kind === 6
      ? await request(history + domain)
      : await call(id, "get_company_history", { domain });
  assert.equal(data.canonicalDomain, domain);
  assert.equal(data.points.length, 10);
  assert.equal(data.points[2].rawScore, null);
  assert.equal(data.points[4].restated, true);
  assert.equal(data.paidCreditsUsed, 0);
}

try {
  const boardReads = await measure("cold board", 1024, 1024, async () => {
    const data = await request(board);
    assert.equal(data.count, 25);
    assert.equal(data.companies[0].domain, "acme.example");
  });
  assert.equal(boardReads, 5, "Repeated requests should share a cache check and one board read");
  trackReads = true;
  assert.equal(
    await measure("cold export", 1024, 1024, analysis),
    11,
    "Expect an empty worker cache, version and rank scans, news, an empty projection and six batches shared by both interfaces",
  );
  assert.equal(worker.peakReads, 6, "A full export must use at most six simultaneous reads");
  await measure("mixed", 12288, 256, mixed);
  const uniqueReads = seen.size;
  const checks = worker.dbRequests.filter((q) => q.table === "verified_worker_read_cache");
  assert.ok(checks.length <= 1 + 129 + 32, "At most one read per shared cache block");
  assert.ok(
    uniqueReads - (checks.length - 1) <= 9 + 597 * 5 + 4,
    "Expect a single set of fallback reads per company",
  );
  await measure("warm burst", 4096, 1024, mixed);
  assert.equal(seen.size, uniqueReads, "Every query in the burst should already be known");
  assert.deepEqual([...premature], [], "A fresh read should never hit the database twice");
  assert.ok(worker.peakReads <= 104, "Distinct cold misses must share the worker read budget");
  assert.ok(worker.dbRequests.every((q) => ["GET", "HEAD"].includes(q.method)));
  assert.deepEqual(worker.unexpected, []);
  console.log("All responses validated. No writes or external requests.");
} finally {
  await worker.dispose();
}
