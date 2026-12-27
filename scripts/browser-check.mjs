// Run after npm run build. This is a standalone Playwright test against the
// actual Cloudflare worker bundle with fictional company/DB responses.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import axe from "axe-core";
import { workerFixture } from "./production-fixture.mjs";

// Match actual server functions without hard-coding build-specific hashes.
const file = readdirSync(".output/server").find((n) => n.includes("start-server-fn-resolver-"));
const functions = new Map(
  Array.from(
    readFileSync(".output/server/" + file, "utf8").matchAll(
      /"([a-f0-9]{64})":\s*\{\s*functionName: "([^"]+)_createServerFn_handler"/g,
    ),
    ([, id, name]) => [id, name],
  ),
);
assert.ok([...functions.values()].includes("getLeaderboard"), "No server function manifest");
const app = await workerFixture();
const http = await app.start();
const browser = await chromium.launch({ headless: true });
const font = (weight) =>
  readFileSync("src/lib/og-fonts/inter-" + weight + ".ttf.b64", "utf8").trim();
const inter = [400, 700]
  .map(
    (w) =>
      "@font-face{font-family:Inter;font-weight:" +
      w +
      ";src:url(data:font/ttf;base64," +
      font(w) +
      ")}",
  )
  .join("\n");
const problems = [];
const check = (ok, message) => {
  if (!ok) problems.push(message);
};
const label = (message) => message.slice(0, 215);

async function session(width, height, theme = "light", touch = false) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    colorScheme: theme,
    timezoneId: "America/Los_Angeles",
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === http.origin) return route.continue();
    if (url.hostname === "fonts.googleapis.com")
      return route.fulfill({ contentType: "text/css", body: inter });
    return route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  page.on("pageerror", (err) =>
    problems.push("Browser exception " + label(err.stack ?? err.message)),
  );
  page.on("console", (entry) => {
    if (/hydrat|React error #4(1[0-9]|2[0-9])/i.test(entry.text()))
      problems.push("Hydration " + label(entry.text()));
  });
  return page;
}
async function open(page, path) {
  const res = await page.goto(http.origin + path, { waitUntil: "networkidle" });
  assert.equal(res.status(), 200, path);
  await page.evaluate(() => document.fonts.ready);
}
async function assess(page, id) {
  if (!(await page.evaluate(() => Boolean(window.axe))))
    await page.addScriptTag({ content: axe.source });
  const results = await page.evaluate(async () => {
    const scan = await window.axe.run({
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      },
    });
    return scan.violations.map((v) => ({
      id: v.id,
      count: v.nodes.length,
      example: v.nodes.slice(0, 2).map((n) => [n.target[0], n.failureSummary?.slice(0, 185)]),
    }));
  });
  if (results.length) console.log(id, JSON.stringify(results));
  check(!results.length, id + " accessibility " + results.map((r) => r.id).join(", "));
}

const method = (path) => functions.get(path.split("/").at(-1));
const search = (page) => page.getByRole("combobox", { name: "Find a company" });
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function noOverflow(page, selector, context) {
  const outside = await page.evaluate((selector) => {
    const width = document.documentElement.clientWidth;
    const bad = [...document.querySelectorAll(selector)].filter((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.width &&
        (rect.x < -1 ||
          rect.right > width + 1 ||
          (element.clientWidth && element.scrollWidth > element.clientWidth + 1))
      );
    });
    return [
      document.documentElement.scrollWidth - width,
      ...bad
        .slice(0, 4)
        .map((el) => el.tagName + " " + el.className + " " + el.scrollWidth + "/" + el.clientWidth),
    ];
  }, selector);
  check(outside[0] <= 1 && outside.length === 1, context + " overflow " + JSON.stringify(outside));
}

async function waterfall(warm) {
  const page = await session(390, 844, warm ? "dark" : "light", true);
  const begin = app.requests.length;
  await open(page, "/");
  const list = app.requests.slice(begin);
  const js = list.filter((x) => x.path.endsWith(".js"));
  if (!warm && process.env["BOOMER_PERF"] === "1") {
    for (const asset of [...js].sort((a, b) => b.bytes - a.bytes))
      console.log("asset", asset.bytes, asset.path);
  }
  const bytes = js.reduce((s, r) => s + r.bytes, 0);
  const gzip = js.reduce((s, r) => s + gzipSync(readFileSync(".output/public" + r.path)).length, 0);
  const rpc = list.filter((x) => x.path.includes("_serverFn"));
  const calls = rpc.map((x) => method(x.path));
  const rpcBytes = rpc.reduce((total, request) => total + request.bytes, 0);
  const html = list.find((x) => x.path === "/")?.bytes;
  console.log(warm ? "Warm worker" : "Cold worker", {
    html,
    bytes,
    gzip,
    scripts: js.length,
    rpcBytes,
    calls,
  });
  check(
    html > 0 &&
      bytes > 0 &&
      bytes < 960_000 &&
      html + bytes + rpcBytes < 1_065_000 &&
      js.length <= 18,
    "Initial-page payload budget exceeded",
  );
  check(
    !js.some((x) =>
      /\/(home-report-sheet|result-view|supply-chain-radar|developer-ecosystem|compare-view|deep-scan-modal)-/.test(
        x.path,
      ),
    ),
    "Unopened feature downloaded",
  );
  check(
    calls.includes("getRoaster") &&
      calls.length <= (warm ? 1 : 2) &&
      calls.every((name) => name === "getScoredCompanies" || name === "getRoaster"),
    "Unexpected initial calls " + calls.join(", "),
  );
  await noOverflow(page, "main, .bi-search", "Home");
  await assess(page, "Home");
  const table = button(page, "Table");
  await table.focus();
  if (warm) await table.tap();
  else await table.press("Enter");
  const ranked = page.getByRole("table", { name: /^Ranked companies/ });
  await ranked.waitFor();
  assert.equal(await ranked.getByRole("link").count(), 25);
  const first = ranked.getByRole("link", { name: "Acme" });
  assert.equal(await first.getAttribute("href"), "/c/acme.example");
  const unranked = page.getByRole("table", { name: /^Unranked reports/ });
  const legacy = unranked.getByRole("link", { name: "Legacy Co" });
  await legacy.waitFor();
  for (const row of [first, legacy]) {
    // Keep the lower panels outside the viewport during the cold-start check.
    await row.evaluate((el) => el.scrollIntoView({ block: "end" }));
    const mark = row.locator(".bi-logo img");
    await mark.waitFor();
    await mark.evaluate((img) => img.decode());
    assert.equal(await mark.getAttribute("src"), "/icon-192.png");
    assert.equal(await mark.getAttribute("alt"), "");
  }
  assert.equal(await unranked.getByText(/% cooked/).count(), 0);
  await button(page, "Next").first().click();
  await page.getByRole("table", { name: /^Ranked companies · page 2 / }).waitFor();
  await button(ranked, "Company").click();
  await page.getByRole("table", { name: /^Ranked companies · page 1 / }).waitFor();
  await noOverflow(page, ".bi-table", "Company table");
  await assess(page, "Company table");
  await button(page, "Map").click();
  const input = search(page);
  const start = performance.now();
  await input.fill("acme.example");
  const link = page.getByRole("link", { name: "Open full report for acme.example", exact: true });
  await link.waitFor();
  assert.equal(await link.getAttribute("href"), "/c/acme.example");
  console.log("Exact match link (ms)", Math.round(performance.now() - start));
  const before = app.requests.length;
  if (warm) await link.tap();
  else await input.press("Enter");
  await page.waitForURL(http.origin + "/c/acme.example");
  const details = page.locator("summary", { hasText: "See all the details" });
  await details.waitFor();
  console.log("Report visible after entering a domain (ms)", Math.round(performance.now() - start));
  const meta = page.locator(".bi-report-meta");
  await meta.waitFor();
  const explanation = await meta.innerText();
  check(
    /Percentile among [0-9,]+ companies scored/.test(explanation) &&
      /Checked .+ UTC/.test(explanation),
    "Missing peer group or date on ranked report",
  );
  await page.waitForLoadState("networkidle");
  const report = app.requests.slice(before);
  check(
    !report.some(
      (x) =>
        x.path.includes("/result-view-") ||
        ["getCompanyDependencies", "getSubprocessors", "getSupplyChainMap"].includes(
          method(x.path),
        ),
    ),
    "Unopened report fetched its detail chunk or graph",
  );
  await page
    .getByRole("link", { name: /How this score works/i })
    .first()
    .waitFor();
  await noOverflow(page, "main, .bi-all", "Report");
  await assess(page, "Company");
  const evidenceStart = performance.now();
  if (warm) {
    await page.goto(http.origin + "/c/acme.example#metric-security");
  } else {
    await details.focus();
    await details.press("Enter");
  }
  await page.locator("#metric-security").waitFor();
  console.log(
    warm ? "Evidence via shared link (ms)" : "Evidence via disclosure (ms)",
    Math.round(performance.now() - evidenceStart),
  );
  check(
    app.requests.slice(before).some((x) => x.path.includes("/result-view-")),
    "Full evidence did not load",
  );
  await page.context().close();
}

async function earlyReportDisclosure() {
  const page = await session(390, 844, "light", true);
  const scripts = Promise.withResolvers();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.fallback();
  });
  try {
    // Let the browser finish the native toggle before React can observe it.
    await page.goto(http.origin + "/c/acme.example", { waitUntil: "commit" });
    const details = page.locator("details.bi-all");
    await details.evaluate((node) => {
      node.addEventListener("toggle", () => (node.toggledBeforeScripts = node.open), {
        once: true,
      });
    });
    await details.locator("summary").first().tap();
    await page.waitForFunction(
      () => document.querySelector("details.bi-all")?.toggledBeforeScripts,
    );
    scripts.resolve();
    await details.locator("#metric-security").waitFor();
    console.log("Evidence opened before hydration appeared on the first tap");
  } finally {
    scripts.resolve();
    await page.context().close();
  }
}

async function docs(width, theme) {
  const page = await session(width, width < 480 ? 844 : 950, theme, width < 480);
  await open(page, "/docs");
  const title = "Docs " + width + " " + theme;
  assert.ok((await page.locator("article").count()) >= 10);
  await noOverflow(page, "main,article,[data-tool],article pre,article code,article button", title);
  const catalog = await (await app.render("/api/public/mcp")).json();
  const tools = await page
    .locator("[data-tool]")
    .evaluateAll((items) => items.map((item) => item.dataset.tool));
  assert.deepEqual(
    tools,
    catalog.tools.map((tool) => tool.name),
  );
  const analysis = page.locator("#analysis");
  const readOnly = await (await app.render("/api/public/mcp?mode=analysis")).json();
  assert.ok(readOnly.readOnly);
  assert.deepEqual(
    readOnly.tools.map((tool) => tool.name),
    ["lookup_company_score", "analyze_companies", "get_company_history"],
  );
  assert.ok((await analysis.innerText()).includes(http.origin + "/api/public/mcp?mode=analysis"));
  await button(page, "Preview results").click();
  const preview = analysis.getByRole("table", { name: "Ranked company preview" });
  await preview.waitFor();
  assert.equal(await preview.locator("tbody tr").count(), 5);
  await analysis.getByRole("combobox", { name: "Sort by", exact: true }).selectOption("aiCredit");
  await preview.waitFor();
  const csv = await analysis.getByRole("link", { name: "Download CSV" }).getAttribute("href");
  assert.equal(csv, "/api/public/v1/leaderboard?view=analysis&sort=aiCredit&format=csv");
  await noOverflow(
    page,
    "#analysis, #analysis code, #analysis button, #analysis table",
    title + " analysis",
  );
  check(
    (await page.locator("main").innerText()).includes(http.origin + "/api/public/mcp"),
    title + " preview origin",
  );
  const weights = page.getByRole("region", { name: "Scoring weights, sources and rules" });
  for (const box of [weights, page.getByRole("region", { name: / example$/ }).first()]) {
    await box.focus();
    const canScroll = await box.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    assert.equal(await box.getAttribute("tabindex"), "0");
    if (canScroll) {
      await box.press("ArrowRight");
      await page.waitForFunction((el) => el.scrollLeft > 0, await box.elementHandle());
    }
  }
  if (width === 390 || width === 1440) await assess(page, title);
  const enlarged = await page.addStyleTag({ content: ":root{font-size:200% !important}" });
  await noOverflow(
    page,
    "main,article,[data-tool],article pre,article code,article button,#analysis,#analysis code,#analysis button,#analysis table",
    title + " 200% text",
  );
  await enlarged.evaluate((el) => el.remove());
  if (width === 390) {
    for (const path of ["/compare", "/compare?a=acme.example&b=beta.example"]) {
      await open(page, path);
      await noOverflow(page, "main", path);
      await assess(page, path + " " + theme);
    }
  }
  await page.context().close();
}

async function revisit() {
  const page = await session(390, 844);
  try {
    await open(page, "/");
    await button(page, "Table").click();
    const row = page.getByRole("row", { name: /^#1 Acme / });
    assert.equal(await row.locator("td").first().innerText(), "#1");
    const level = row.locator("td").last();
    const initial = await level.innerText();
    assert.doesNotMatch(initial, /unavailable|pending/i);
    const id = [...functions].find(([, name]) => name === "getScoredCompanies")?.[0];
    assert.ok(id);
    const requests = [];
    await page.route("**/_serverFn/" + id + "**", async (route) => {
      requests.push(route.request().url());
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.continue();
    });
    // The router turns off focus refetch by default. Simulate a user returning
    // to an old tab. Only the review flags should be stale at 35 seconds.
    await page.clock.setFixedTime(new Date(Date.now() + 35_000));
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
    await row.getByText("Review unavailable").waitFor();
    await row.getByText(initial, { exact: true }).waitFor();
    assert.equal(requests.length, 1);
    console.log("Rechecked stale review flags and restored the verified level");
  } finally {
    await page.context().close();
  }
}

async function directoryFailure() {
  const page = await session(390, 844, "light", true);
  const actual = Date.now;
  // Expire both the fresh and emergency copies on the local worker.
  Date.now = () => actual() + 20 * 60 * 1000;
  app.faults.add("directory");
  try {
    await open(page, "/");
    const retry = button(page, "Retry saved companies");
    await retry.waitFor();
    await search(page).fill("fixture500.example");
    await page
      .getByRole("link", { name: "Check for a saved report for fixture500.example" })
      .waitFor();
    app.faults.delete("directory");
    await retry.click();
    await page.getByRole("link", { name: "Open full report for fixture500.example" }).waitFor();
    await search(page).press("Enter");
    await page.locator(".bi-all summary").waitFor();
    console.log("Recovered panel saved companies");
  } finally {
    Date.now = actual;
    app.faults.delete("directory");
    await page.context().close();
  }
}

async function deferredReport() {
  const page = await session(1280, 900);
  for (const [query, name] of [
    ["?company=acme.example", "Company report"],
    ["?company=acme.example&compare=beta.example", "Compare companies"],
  ]) {
    // Exercise a fast cache hit while the deferred drawer is still downloading.
    if (name === "Compare companies") {
      await page.route("**/assets/home-report-sheet-*.js", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        await route.continue();
      });
    }
    await open(page, "/" + query);
    const dialog = page.getByRole("dialog", { name });
    await dialog.waitFor();
    await dialog.getByText("Acme", { exact: false }).first().waitFor();
    if (name === "Compare companies") {
      await dialog.getByText("Beta", { exact: false }).first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get("compare"), "beta.example");
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await search(page).focus();
  }
  console.log("Deferred report, comparison and keyboard close passed");
  await page.context().close();
}

async function panelFailure(fn, name) {
  const page = await session(1280, 900);
  let tries = 0,
    down = true;
  const id = [...functions].find(([, f]) => f === fn)?.[0];
  assert.ok(id, fn);
  await page.route("**/_serverFn/" + id + "**", (route) => {
    tries++;
    return down
      ? route.fulfill({
          status: 503,
          contentType: "text/plain",
          body: "This panel is unavailable.",
        })
      : route.continue();
  });
  await open(page, "/#rankings");
  const retry = button(page, "Retry " + name);
  await retry.waitFor({ timeout: 18000 });
  assert.ok(tries > 0);
  await search(page).fill("acme.example");
  await page.getByRole("link", { name: "Open full report for acme.example" }).waitFor();
  down = false;
  await retry.click();
  await retry.waitFor({ state: "hidden" });
  await search(page).press("Enter");
  await page.waitForURL(http.origin + "/c/acme.example");
  await page.locator(".bi-all summary").waitFor();
  await page.context().close();
  console.log("Recovered panel", name);
}
try {
  await waterfall(false);
  await waterfall(true);
  await earlyReportDisclosure();
  await revisit();
  for (const theme of ["light", "dark"]) {
    for (const width of [320, 390, 768, 1440]) await docs(width, theme);
  }
  app.allowQueueSeeding();
  await deferredReport();
  await directoryFailure();
  for (const [fn, name] of Object.entries({
    getLeaderboard: "rankings",
    getVulnerabilityFeed: "incident feed",
    getCohorts: "company groups",
    getFortune500: "Fortune 500",
    getRoastFeed: "company letters",
  }))
    await panelFailure(fn, name);
  assert.deepEqual(app.unexpected, []);
  assert.deepEqual(problems, []);
  console.log("Production browser suite passed");
} finally {
  if (problems.length) console.error(problems);
  await browser.close();
  http.close();
  await app.dispose();
}
