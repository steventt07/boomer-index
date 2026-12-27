// Run each failure with a fresh compiled Worker and cold in-memory caches.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { workerFixture } from "./production-fixture.mjs";
import { parseGateConfig, runBoomerGate } from "./boomer-gate.mjs";

const scenario = process.argv[2];
if (!scenario) {
  for (const fault of [
    "lookups",
    "lookup_aliases",
    "bad_payload",
    "rank",
    "rank_reuse",
    "singleton",
    "stale",
    "feed_items",
    "subprocessor_lists",
    "analysis",
    "healthy",
  ]) {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), fault], { stdio: "inherit" });
  }
  process.exit(0);
}
const worker = await workerFixture({ includeVendor: scenario === "healthy" });
const render = worker.render;
const post = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const rpc = (method, params) =>
  render("/api/public/mcp", post({ id: 1, jsonrpc: "2.0", method, params }));
const call = (name, args) => rpc("tools/call", { name, arguments: args });
const toolBody = async (resp) => {
  const data = await resp.json();
  assert.equal(data.error, undefined);
  return JSON.parse(data.result.content[0].text);
};
const runGate = async (domain, params = {}) =>
  runBoomerGate({
    config: { ...parseGateConfig({ INPUT_DOMAINS: domain }, []), ...params },
    fetchImpl: render,
    log: () => {},
    errorLog: () => {},
  });

async function failure() {
  const subject = scenario === "lookup_aliases" ? "alias.example" : "acme.example";
  const blockCriticalSubprocessor = scenario === "subprocessor_lists";
  const params = { blockCriticalSubprocessor };
  const singleton = scenario === "singleton";
  if (scenario === "stale") {
    const healthy = await render("/api/public/v1/verify?domain=acme.example");
    assert.equal((await healthy.json()).pass, true);
    const now = Date.now();
    Date.now = () => now + 61_000;
    worker.faults.add("rank");
  } else worker.faults.add(scenario);
  const query = new URLSearchParams({ ...params, domain: subject });
  const batch = { ...params, domains: [subject] };
  const responses = [
    await render("/api/public/v1/verify?" + query),
    await render("/api/public/v1/audit", post(batch)),
    await call("verify_domain_trust", { ...params, domain: subject }),
    await call("audit_vendor_stack", batch),
  ];
  for (const [i, response] of responses.entries()) {
    const data = i >= 2 ? await toolBody(response) : await response.json();
    assert.equal(
      response.status,
      singleton ? 200 : 503,
      scenario + " check #" + i + " " + JSON.stringify(data).slice(0, 290),
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.notEqual(data.overallPass, true);
    assert.notEqual(data.pass, true);
    if (singleton) {
      assert.equal(data.pass ?? data.overallPass, false);
      assert.equal((data.vendors?.[0] ?? data).scoreBasis, "singleton");
    } else assert.equal(data.code, "service_unavailable");
  }
  assert.equal((await runGate(subject, params)).exitCode, 1);
  if (blockCriticalSubprocessor) assert.equal((await runGate(subject)).exitCode, 0);
}

async function seo() {
  for (const prefix of ["/c/", "/company/"]) {
    for (const [domain, status] of [
      ["acme.example", 200],
      ["alias.example", 200],
      ["missing.example", 404],
      ["invalid", 404],
      ["offline.example", 503],
    ]) {
      const response = await render(prefix + domain);
      const html = await response.text();
      assert.equal(response.status, status, domain);
      const saved = status === 200;
      assert.equal(html.includes('type="application/ld+json"'), saved);
      assert.equal(html.includes('property="og:image"'), saved);
      assert.equal(html.includes('name="robots" content="noindex'), !saved);
      if (saved) {
        assert.match(
          html,
          /<link rel="canonical" href="https:\/\/boomerindex.com\/c\/acme\.example"/,
        );
        assert.match(html, /\/api\/public\/og\/acme\.example\.png/);
        assert.match(html, /"@type":"Report"/);
        assert.equal(response.headers.has("x-robots-tag"), false);
      } else {
        assert.equal(response.headers.get("x-robots-tag"), "noindex");
        assert.equal(response.headers.get("cache-control"), "no-store");
        if (status === 503) assert.ok(Number(response.headers.get("retry-after")) > 0);
      }
    }
  }
  for (const [domain, status] of [
    ["beta.example", 200],
    ["missing.example", 200],
    ["offline.example", 503],
  ]) {
    const response = await render("/compare?a=acme.example&b=" + domain);
    const html = await response.text();
    const both = domain === "beta.example";
    assert.equal(response.status, status, "compare " + domain);
    assert.equal(html.includes('property="og:image"'), both);
    assert.equal(html.includes('name="robots" content="noindex'), !both);
    if (!both) assert.equal(response.headers.get("cache-control"), "no-store");
    if (status === 503) {
      assert.match(html, /Retry comparison/);
      assert.doesNotMatch(html, /Not scored yet/);
      assert.ok(Number(response.headers.get("retry-after")) > 0);
    }
  }
  const failed = await render("/c/offline.example.md");
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("cache-control"), "no-store");
  assert.equal((await render("/c/missing.example.md")).status, 404);
}
async function references() {
  const discovery = await (await render("/api/public/mcp")).json();
  const list = await (await rpc("tools/list", {})).json();
  assert.equal(discovery.readOnly, false);
  assert.deepEqual(discovery.tools, list.result.tools);
  assert.deepEqual(
    discovery.tools.filter((tool) => !tool.annotations.readOnlyHint).map((t) => t.name),
    ["post_roast"],
  );
  const html = await (await render("/docs")).text();
  const names = [...html.matchAll(/data-tool="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    names,
    discovery.tools.map((t) => t.name),
  );
  for (const page of ["/docs.md", "/skill.md"]) {
    const md = await (await render(page)).text();
    for (const tool of discovery.tools) {
      const access = tool.annotations.readOnlyHint ? "Read · no key" : "Write · bearer key";
      assert.ok(
        md.includes(
          "| " +
            String.fromCharCode(96) +
            tool.name +
            String.fromCharCode(96) +
            " | " +
            access +
            " |",
        ),
        page + " " + tool.name,
      );
      assert.ok(
        html
          .split('data-tool="' + tool.name + '"')[1]
          .split("</li>")[0]
          .includes(access),
      );
    }
  }
  const denied = await call("post_roast", {
    domain: "acme.example",
    text: "Fictional test of the authorization boundary.",
  });
  assert.equal((await toolBody(denied)).code, "key_required");
}
async function health() {
  // PostgREST can reject estimated or planned counts even when the table is readable.
  const initial = worker.dbRequests.length;
  const response = await render("/api/public/health");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).checks.database.ok, true);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(worker.dbRequests.slice(initial), [
    { table: "lookups", method: "HEAD", select: "domain", limit: "1", count: null },
  ]);
  worker.faults.add("lookups");
  try {
    const down = await render("/api/public/health");
    assert.equal(down.status, 503);
    assert.equal((await down.json()).checks.database.ok, false);
    assert.equal(down.headers.get("cache-control"), "no-store");
  } finally {
    worker.faults.delete("lookups");
  }
}

const researchPath = "/api/public/v1/leaderboard?view=analysis";
const historyPath = "/api/public/v1/score?view=history&domain=";
const readOnly = "/api/public/mcp?mode=analysis";
const analysisCall = (name, args) =>
  render(
    readOnly,
    post({ jsonrpc: "2.0", id: "read", method: "tools/call", params: { name, arguments: args } }),
  );

async function rankReuse() {
  // A one-row page must still supply the full population to a later request.
  const base = Date.parse("2026-12-15T12:00:00Z");
  Date.now = () => base;
  const page = await (await render(researchPath + "&limit=1")).json();
  assert.equal(page.companies.length, 1);
  assert.equal(page.total, 599);
  worker.faults.add("rank");
  Date.now = () => base + 15_000;
  const lookup = (domain) => render("/api/public/v1/score?domain=" + domain);
  const first = await lookup("acme.example");
  assert.match(first.headers.get("Server-Timing"), /rankpool;desc="checked"/);
  const api = await first.json();
  const mcp = await toolBody(
    await analysisCall("lookup_company_score", { domain: "beta.example" }),
  );
  for (const card of [api, mcp]) {
    assert.equal(card.result.scoreBasis, "percentile");
    assert.equal(card.result.rankPool.asOf, page.asOf);
    assert.equal(card.result.rankPool.size, page.total);
    assert.equal(card.reviewUnknown, false);
  }
  assert.equal(api.result.rankPool.rank, 1);
  assert.equal(mcp.result.rankPool.rank, page.totalRanks);
  const scans = () =>
    worker.dbRequests.filter(
      (q) =>
        q.table === "lookups" && q.select?.startsWith("domain,score,incomplete,method_version:"),
    ).length;
  assert.equal(scans(), 0);
  // The source verification time, not the later scorecard read, starts the TTL.
  Date.now = () => base + 60_000;
  const expired = await (await lookup("fixture3.example")).json();
  assert.equal(scans(), 1);
  assert.equal(expired.result.scoreBasis, "unavailable");
  assert.equal(expired.result.rankPool, undefined);
  const expiredMcp = await toolBody(
    await analysisCall("lookup_company_score", { domain: "fixture4.example" }),
  );
  assert.equal(expiredMcp.result.scoreBasis, "unavailable");
  assert.equal(expiredMcp.result.rankPool, undefined);
}

async function analysisChecks() {
  // An unchanged comparison runs inside one UTC day even on a midnight CI run.
  const baseTime = Date.parse("2026-12-15T12:00:00Z");
  Date.now = () => baseTime;
  const start = worker.dbRequests.length;
  const discovery = await (await render(readOnly)).json();
  const names = discovery.tools.map((t) => t.name);
  assert.deepEqual(names, ["lookup_company_score", "analyze_companies", "get_company_history"]);
  assert.equal(discovery.readOnly, true);
  assert.ok(discovery.tools.every((t) => t.annotations.readOnlyHint));
  assert.ok(discovery.endpoint.endsWith("?mode=analysis"));
  assert.equal((await render(readOnly, { headers: { Accept: "text/event-stream" } })).status, 405);
  assert.equal((await render(readOnly + "&mode=analysis")).status, 400);
  const preflight = await render(readOnly, {
    method: "OPTIONS",
    headers: { origin: "https://analysis.example" },
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /Mcp-Method/i);
  assert.equal((await render(readOnly, { headers: { Origin: "null" } })).status, 403);
  for (const name of ["post_roast", "list_roasts", "audit_vendor_stack", "check_domain_hygiene"]) {
    const body = await (await analysisCall(name, { domain: "acme.example" })).json();
    assert.equal(body.error.code, -32602);
  }
  const oversize = await render(readOnly, post({ padding: "α".repeat(33000) }));
  assert.equal(oversize.status, 413);
  assert.equal((await render(readOnly, { method: "POST", body: "{" })).status, 400);
  for (const bad of [
    researchPath + "&view=analysis",
    researchPath + "&offset=-1",
    researchPath + "&format=yaml",
    historyPath + "a.example&before=2026-02-29",
    historyPath + "acme.example&domain=beta.example",
    "/api/public/v1/score?view=oops&domain=acme.example",
  ]) {
    assert.equal((await render(bad)).status, 400, bad);
  }
  assert.equal(
    (await (await analysisCall("analyze_companies", { limit: 26 })).json()).result.isError,
    true,
  );
  const version = "2026-07-28";
  const metadata = {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const modern = (method, params = {}, extra = {}) => {
    const cfg = post({ jsonrpc: "2.0", id: 15, method, params: { _meta: metadata, ...params } });
    return render(readOnly, {
      ...cfg,
      headers: { ...cfg.headers, "MCP-Protocol-Version": version, "Mcp-Method": method, ...extra },
    });
  };
  const found = await (await modern("server/discover")).json();
  assert.equal(found.result.resultType, "complete");
  assert.ok(found.result.supportedVersions.includes(version));
  assert.equal((await modern("tools/list", {}, { "Mcp-Method": "tools/call" })).status, 400);
  const params = { name: "analyze_companies", arguments: { limit: 4 } };
  assert.equal((await modern("tools/call", params, { "Mcp-Name": "other" })).status, 400);
  assert.equal(worker.dbRequests.length, start);
  const init = await (await rpc("initialize", { protocolVersion: "2025-11-25" })).json();
  assert.equal(init.result.protocolVersion, "2025-11-25");
  const response = await render(researchPath + "&limit=4");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("Server-Timing"), /^analysis;desc="direct";dur=\d+$/);
  const projections = worker.dbRequests.filter((q) => q.table === "analysis_snapshot_cache");
  assert.equal(projections.length, 1);
  assert.equal(projections[0].method, "GET");
  const details = worker.dbRequests.filter((q) => q.select?.includes("saved_domain:"));
  assert.equal(details.length, 6);
  assert.ok(
    details.every(
      (q) => !q.select.split(",").includes("result") && !q.select.includes("observations"),
    ),
  );
  const first = await response.json();
  assert.equal(first.total, 599);
  assert.equal(first.summary.count, 599);
  assert.equal(first.companies[0].rank, 1);
  assert.equal(first.nextOffset, 4);
  const rpcResponse = await modern("tools/call", params, { "Mcp-Name": params.name });
  assert.match(rpcResponse.headers.get("Server-Timing"), /^analysis;desc="local";dur=\d+$/);
  const rpcPage = await rpcResponse.json();
  assert.equal(rpcPage.result.resultType, "complete");
  assert.deepEqual(rpcPage.result.structuredContent, first);
  const csv = await render(researchPath + "&format=csv");
  assert.equal(csv.headers.get("X-Boomer-Snapshot"), first.snapshot);
  assert.equal(csv.headers.get("X-Total-Count"), "599");
  assert.equal((await csv.text()).trimEnd().split("\r\n").length, 600);
  assert.equal((await render(researchPath + "&snapshot=" + "0".repeat(64))).status, 409);
  const h = await (await render(historyPath + "alias.example&limit=3")).json();
  assert.equal(h.canonicalDomain, "acme.example");
  assert.equal(h.points.length, 3);
  assert.equal(h.nextBefore, h.points[0].date);
  const next = await toolBody(
    await analysisCall("get_company_history", { domain: "acme.example", before: h.nextBefore }),
  );
  assert.equal(next.points.length, 7);
  assert.ok(next.points.at(-1).date < h.points[0].date);
  assert.equal(next.points[2].rawScore, null);
  assert.equal(next.points[4].restated, true);
  assert.equal((await render(historyPath + "missing.example")).status, 404);
  assert.equal((await render(historyPath + "offline.example")).status, 503);
  // This fixture has no shared blocks. A concurrent refresh makes one view
  // check plus the two original source scans. Neither revision escapes.
  assert.equal("revision" in first, false);
  const now = Date.now();
  Date.now = () => now + 31_000;
  const beforeRefresh = worker.dbRequests.length;
  const refreshed = await Promise.all([
    render(researchPath + "&limit=4").then((r) => r.json()),
    analysisCall("analyze_companies", { limit: 4 }).then(toolBody),
  ]);
  const refreshTables = ["feed_items", "lookups", "verified_worker_read_cache"];
  const tablesSince = (i) =>
    worker.dbRequests
      .slice(i)
      .map((q) => q.table)
      .sort();
  assert.deepEqual(tablesSince(beforeRefresh), refreshTables);
  assert.notEqual(refreshed[0].asOf, first.asOf);
  assert.equal(refreshed[0].snapshot, first.snapshot);
  assert.deepEqual(refreshed[0], refreshed[1]);
  // A hot reader gets the original verified value immediately while a single
  // Worker lifetime task rechecks it. The next expiry costs no waiting reader.
  Date.now = () => now + 52_000;
  const beforeBackground = worker.dbRequests.length;
  const early = await (await render(researchPath + "&limit=4")).json();
  assert.deepEqual(early, refreshed[0]);
  await worker.finishBackground();
  assert.deepEqual(tablesSince(beforeBackground), refreshTables);
  Date.now = () => now + 62_000;
  const hot = await (await render(researchPath + "&limit=4")).json();
  assert.notEqual(hot.asOf, early.asOf);
  assert.equal(hot.snapshot, first.snapshot);
  assert.deepEqual(tablesSince(beforeBackground), refreshTables);
  // An expired successful snapshot must fail closed on a database outage.
  Date.now = () => now + 83_000;
  worker.faults.add("lookups");
  assert.equal((await render(researchPath)).status, 503);
  assert.equal((await analysisCall("analyze_companies", {})).status, 503);
  assert.equal((await render(historyPath + "acme.example")).status, 503);
  worker.faults.clear();
  worker.faults.add("analysis_race");
  assert.equal((await render(researchPath)).status, 503);
  worker.faults.clear();
  worker.faults.add("feed_items");
  const unknown = await (await render(researchPath + "&review=unknown")).json();
  assert.equal(unknown.total, 599);
  assert.equal(unknown.summary.unknown, 599);
  worker.faults.clear();
  assert.equal((await (await render(researchPath + "&review=unknown")).json()).total, 0);
}

async function healthy() {
  await health();
  await seo();
  await references();
  const board = await (await render("/api/public/v1/leaderboard?sort=least&limit=12")).json();
  assert.equal(board.companies.length, 12);
  const percentages = [...new Set(board.companies.map((row) => row.score))];
  assert.ok(percentages.length < board.companies.length, "The fixture should contain a tie");
  for (const row of board.companies) {
    assert.equal(row.rank, percentages.indexOf(row.score) + 1);
    assert.equal(row.rankPool.rank, row.rank);
    assert.ok(row.rankPool.companiesAtRank >= 1);
  }
  assert.ok(board.unranked.every((row) => row.rank === null));
  for (const domain of ["acme.example", "alias.example"]) {
    const scoreResponse = await render("/api/public/v1/score?domain=" + domain);
    assert.equal(scoreResponse.headers.get("cache-control"), "no-store");
    const { ok, cached, ...score } = await scoreResponse.json();
    assert.ok(ok && cached);
    assert.equal(score.canonicalDomain, "acme.example");
    assert.equal(score.subprocessors.vendors[0].linked.domain, "fixture33.example");
    assert.ok(Number.isFinite(score.subprocessors.vendors[0].linked.score));
    assert.equal(score.subprocessors.vendors[0].linked.incomplete, false);
    assert.deepEqual(score, await toolBody(await call("lookup_company_score", { domain })));
    const single = await (
      await render("/api/public/v1/verify?domain=" + domain + "&blockCriticalSubprocessor=true")
    ).json();
    assert.equal(single.domain, "acme.example");
    assert.equal(single.pass, true);
    assert.equal(single.rankPool.size, 599);
    assert.equal(single.rankPool.rank, 1);
    assert.equal(score.result.rankPool.rank, 1);
    const audit = await runGate(domain, { blockCriticalSubprocessor: true });
    assert.equal(audit.exitCode, 0);
    assert.equal(audit.audit.vendors[0].domain, domain);
    assert.equal(audit.audit.vendors[0].reportUrl, "https://boomerindex.com/c/acme.example");
    assert.equal(
      (
        await toolBody(
          await call("verify_domain_trust", { domain, blockCriticalSubprocessor: true }),
        )
      ).pass,
      true,
    );
  }
  for (const domain of ["beta.example", "legacy.example"]) {
    assert.equal((await runGate(domain)).exitCode, 1);
    assert.equal(
      (await render("/api/public/v1/verify?strictStatus=true&domain=" + domain)).status,
      422,
    );
  }
  assert.equal((await render("/api/public/v1/verify?domain=missing.example")).status, 404);
  assert.equal((await runGate("missing.example")).exitCode, 0);
  assert.equal((await runGate("missing.example", { failOnUnscored: true })).exitCode, 1);
  for (const path of [
    "badge?domain=acme.example",
    "card?domain=acme.example",
    "compare-card?a=acme.example&b=beta.example",
  ]) {
    const response = await render("/api/public/" + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /must-revalidate/);
  }
  // Exercise the compiled worker's asset binding even for companies without a fixture score.
  for (const [path, domains] of [
    ["badge?domain=mistral.ai", ["mistral.ai"]],
    ["card?domain=openai.com", ["openai.com"]],
    ["compare-card?a=openai.com&b=deepmind.google", ["openai.com", "deepmind.google"]],
  ]) {
    const response = await render("/api/public/" + path);
    assert.equal(response.status, 200);
    const svg = await response.text();
    for (const domain of domains) {
      const png = readFileSync(".output/public/company-icons/" + domain + ".png");
      assert.ok(svg.includes("data:image/png;base64," + png.toString("base64")), path);
    }
  }
  // A second company can be cached late in the shared pool window. It must
  // revalidate with a healthy database even while the company TTL is fresh.
  const clock = Date.now();
  Date.now = () => clock + 50_000;
  const read = async () => await (await render("/api/public/v1/verify?domain=acme.example")).json();
  const first = await read();
  Date.now = () => clock + 61_000;
  const next = await read();
  assert.ok(first.pass && next.pass);
  assert.ok(Date.parse(next.rankPool.asOf) > Date.parse(first.rankPool.asOf));
  assert.equal((await render("/api/public/jobs/drain-score-queue")).status, 401);
  assert.equal((await render("/api/public/feedback")).status, 503);
}
try {
  if (scenario === "analysis") await analysisChecks();
  else if (scenario === "rank_reuse") await rankReuse();
  else if (scenario === "healthy") await healthy();
  else await failure();
  assert.deepEqual(worker.unexpected, []);
  assert.ok(
    worker.dbRequests.every((q) => ["GET", "HEAD"].includes(q.method)),
    "Public reads may not write",
  );
  console.log("Worker check passed", scenario);
} finally {
  await worker.dispose();
}
