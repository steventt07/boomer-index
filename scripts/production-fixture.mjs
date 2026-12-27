// Offline worker fixture. The browser may reach only this loopback origin.
// Install the server-side fetch stub before importing any application code.
import { readFileSync, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { extname, resolve, sep } from "node:path";
import { once } from "node:events";

const output = resolve(".output/public");
const methodVersion = /CURRENT_METHOD_VERSION = "([^"]+)"/.exec(
  readFileSync("src/lib/history.ts", "utf8"),
)[1];
const checked = "2026-12-09T01:12:00Z";
const makeRow = (i) => {
  const domain =
    i === 0
      ? "acme.example"
      : i === 1
        ? "beta.example"
        : i === 599
          ? "legacy.example"
          : "fixture" + i + ".example";
  const logo = i === 0 || i === 599 ? "/icon-192.png" : null;
  const name = i === 0 ? "Acme" : i === 1 ? "Beta" : i === 599 ? "Legacy Co" : "Fixture " + i;
  const score = i === 0 ? 0 : i === 1 ? 100 : 1 + ((i * 3) % 97);
  const metrics = ["security", "hygiene", "deployment"].map((key, index) => ({
    key,
    name: ["Security posture", "Email & web hygiene", "Time to deployment"][index],
    score,
    noData: false,
    baseWeight: [24, 6.4, 6.4][index],
    usedWeight: [74.4, 12.8, 12.8][index],
    signals: [
      { text: "Published " + key + " information", sourceUrl: "https://" + domain + "/" + key },
    ],
    explanation: "Public documentation is available.",
  }));
  const version = i === 599 ? "v10.7-verified-vuln-sources" : methodVersion;
  const result = {
    company: { name, domain, logo },
    methodVersion: version,
    score,
    rawScore: score,
    incomplete: false,
    cached: true,
    missingMetrics: [],
    industry: "Technology",
    researchedAt: checked,
    metrics,
    _incidentLedger: [],
  };
  return {
    domain,
    name,
    score,
    revision: String(1000 + i),
    raw_score: String(score),
    method_version: version,
    created_at: checked,
    scored_at: checked,
    industry: "Technology",
    logo,
    incomplete: false,
    control_filing: null,
    result,
  };
};
const companies = Array.from({ length: 600 }, (_, i) => makeRow(i)).sort((a, b) =>
  a.domain.localeCompare(b.domain),
);
const mime = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
};

export async function workerFixture({ readDelayMs = 0, onRead, includeVendor = false } = {}) {
  const requests = [],
    dbRequests = [],
    unexpected = [];
  // Each test can simulate an outage before the worker cache is warmed.
  const faults = new Set();
  let activeReads = 0;
  let peakReads = 0;
  let allowSeeding = false;
  const config = {
    SUPABASE_URL: "https://db.fixture.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "fake-integration-only",
    LOVABLE_CRON_SECRET: "fixture-cron-key",
  };
  Object.assign(process.env, config);
  delete process.env.CONTEXT_DEV_API_KEY;
  delete process.env.LOVABLE_API_KEY;
  delete process.env.FEEDBACK_BOT_TOKEN;
  registerHooks({
    load(url, ctx, next) {
      if (new URL(url).pathname.endsWith(".wasm")) {
        return {
          format: "module",
          shortCircuit: true,
          source: `import fs from "node:fs"; export default new WebAssembly.Module(fs.readFileSync(new URL(${JSON.stringify(url)})));`,
        };
      }
      return next(url, ctx);
    },
  });
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const params = url.searchParams;
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    if (url.origin !== config.SUPABASE_URL || !url.pathname.startsWith("/rest/v1/")) {
      unexpected.push(url.hostname);
      return new Response("External traffic disabled", { status: 403 });
    }
    dbRequests.push({
      table,
      method: request.method,
      select: params.get("select"),
      limit: params.get("limit"),
      count: request.headers.get("prefer")?.match(/count=(\w+)/)?.[1] ?? null,
    });
    if (!["GET", "HEAD"].includes(request.method)) {
      // The public home maintenance check is allowed to read, but it must never get a job lease.
      if (table.startsWith("rpc/")) return Response.json(false);
      // The existing on-visit cooldown may seed jobs via maintainFeeds. Only
      // mock those inserts when a test opens the optional maintenance panels.
      if (
        table === "score_queue" &&
        request.method === "POST" &&
        allowSeeding &&
        params.has("on_conflict")
      )
        return Response.json([]);
      unexpected.push(request.method + " " + table);
      return Response.json({ message: "No database writes in browser fixtures" }, { status: 403 });
    }
    onRead?.(url);
    if (readDelayMs) {
      peakReads = Math.max(peakReads, ++activeReads);
      await new Promise((done) => setTimeout(done, readDelayMs));
      activeReads--;
    }
    const domain = params.get("domain") ?? "";
    const select = params.get("select") ?? "";
    const failure =
      table === "lookups" && select.startsWith("domain,score,incomplete,method_version:")
        ? "rank"
        : table;
    if (
      table === "lookups" &&
      select.startsWith("domain,name,logo,score,incomplete,method_version:") &&
      faults.has("directory")
    )
      return Response.json({ message: "Test directory unavailable" }, { status: 400 });
    if (faults.has(failure))
      return Response.json({ message: "Test database read failed" }, { status: 400 });
    if (table === "lookups" && domain.includes("offline.example"))
      return Response.json({ message: "Fixture unavailable" }, { status: 400 });
    let rows = [];
    if (table === "lookups") {
      rows = companies.filter(
        (r) =>
          !domain ||
          (domain.startsWith("gt.") && r.domain > domain.slice(3)) ||
          domain === "eq." + r.domain ||
          (domain.startsWith("in.(") &&
            domain
              .slice(4, -1)
              .split(",")
              .some((item) => item.replaceAll('"', "") === r.domain)),
      );
      const compact = select.includes("saved_domain:result->company->>domain");
      if (faults.has("analysis_race") && select.includes("revision:xmin")) {
        // A correction after the rank scan can leave score and dates unchanged.
        const isDetail = compact;
        rows = rows.map((r) => ({ ...r, revision: isDetail ? "9101" : "9100" }));
      }
      if (select === "domain,revision:xmin") {
        rows = rows.map(({ domain, revision }) => ({ domain, revision }));
      } else if (select.includes("saved_company:result->company")) {
        rows = rows.map(({ domain, name, logo, incomplete, result }) => ({
          domain,
          name,
          logo,
          incomplete,
          saved_company: result.company,
          saved_score: result.score,
          saved_raw: result.rawScore,
          saved_incomplete: result.incomplete,
          saved_method: result.methodVersion,
          metrics: result.metrics,
        }));
      } else if (compact) {
        rows = rows.map(({ result, ...r }) => ({
          ...r,
          saved_domain: result.company.domain,
          saved_name: result.company.name,
          saved_score: result.score,
          saved_raw: result.rawScore,
          saved_incomplete: result.incomplete,
          saved_method: result.methodVersion,
          metrics: result.metrics,
          researched: result.researchedAt,
          ledger: result._incidentLedger,
        }));
      }
      if (failure === "rank" && faults.has("singleton"))
        rows = rows.filter((r) => r.domain === "acme.example");
      if (faults.has("bad_payload") && (select === "result" || select === "domain,result"))
        rows = rows.map((r) => ({ ...r, result: null }));
    } else if (table === "score_history" && domain.startsWith("eq.")) {
      const saved = companies.find((r) => domain === "eq." + r.domain);
      if (saved) {
        rows = Array.from({ length: 10 }, (_, i) => ({
          domain: saved.domain,
          snapshot_date: new Date(Date.parse(checked) - (9 - i) * 86_400_000)
            .toISOString()
            .slice(0, 10),
          score: i === 2 ? null : saved.score,
          method_version: i < 4 ? "earlier-test-method" : saved.method_version,
          restated: i === 4,
        }));
      }
    } else if (
      table === "subprocessor_lists" &&
      (domain.includes("acme.example") ||
        (includeVendor && !domain && params.get("status") === "eq.found"))
    ) {
      rows = [
        {
          domain: "acme.example",
          status: "found",
          source_url: "https://acme.example/vendors",
          fetched_at: checked,
          vendors: includeVendor ? [{ name: "Fixture 33", key: "fixture 33" }] : [],
        },
      ];
    } else if (table === "lookup_aliases" && params.get("input")?.includes("domain:alias.example"))
      rows = [{ input: "domain:alias.example", domain: "acme.example" }];
    else if (table === "feed_state")
      rows = [
        {
          id: "public_feeds",
          last_ingest_at: new Date().toISOString(),
          last_success_at: new Date().toISOString(),
        },
      ];
    const count = rows.length;
    const offset = Number(params.get("offset") ?? 0);
    rows = rows.slice(offset, offset + Number(params.get("limit") ?? rows.length));
    const single = request.headers.get("accept")?.includes("vnd.pgrst.object");
    const headers = {
      "Content-Type": "application/json",
      "Content-Range": count ? "0-" + (count - 1) + "/" + count : "*/0",
    };
    return new Response(
      request.method === "HEAD" ? null : JSON.stringify(single ? (rows[0] ?? null) : rows),
      { headers },
    );
  };
  const entry = (await import("../.output/server/index.mjs")).default;
  const ASSETS = {
    async fetch(request) {
      const url = new URL(request.url);
      if (
        request.method !== "GET" ||
        url.origin !== "https://boomerindex.com" ||
        !/^\/(?:company-icons\/[a-z0-9.-]+\.(?:png|jpg)|icon-192\.png)$/.test(url.pathname)
      ) {
        unexpected.push(request.url);
        return new Response(null, { status: 403 });
      }
      return new Response(readFileSync(output + url.pathname));
    },
  };
  const tasks = new Set();
  async function render(path, init = {}) {
    const ctx = {
      waitUntil(p) {
        const work = Promise.resolve(p);
        tasks.add(work);
        work.finally(() => tasks.delete(work));
      },
      passThroughOnException() {},
    };
    return entry.fetch(
      new Request(new URL(path, "https://boomerindex.com"), init),
      { ...config, ASSETS },
      ctx,
    );
  }
  async function start() {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://" + req.headers.host);
        const path = resolve(output, "." + url.pathname);
        if (path.startsWith(output + sep) && existsSync(path) && statSync(path).isFile()) {
          const bytes = readFileSync(path);
          requests.push({ path: url.pathname, bytes: bytes.length });
          res.writeHead(200, {
            "Content-Type": mime[extname(path)] || "application/octet-stream",
            "Cache-Control": "public, max-age=3600",
          });
          res.end(bytes);
          return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const response = await render(url, {
          method: req.method,
          headers: req.headers,
          ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
        });
        const bytes = Buffer.from(await response.arrayBuffer());
        requests.push({ path: url.pathname, bytes: bytes.length, status: response.status });
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(bytes);
      } catch (error) {
        console.error(error);
        res.writeHead(500);
        res.end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return {
      origin: "http://127.0.0.1:" + server.address().port,
      close: () => {
        server.closeAllConnections();
        server.close();
      },
    };
  }
  return {
    render,
    start,
    requests,
    dbRequests,
    get peakReads() {
      return peakReads;
    },
    unexpected,
    faults,
    allowQueueSeeding() {
      allowSeeding = true;
    },
    async finishBackground() {
      while (tasks.size) await Promise.allSettled([...tasks]);
    },
    async dispose() {
      await Promise.allSettled([...tasks]);
      globalThis.fetch = nativeFetch;
    },
  };
}
