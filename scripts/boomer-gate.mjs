import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { freshPool, RANK_POOL_CACHE_TTL_MS } from "../src/lib/gate-snapshot.mjs";
import { manifestMatches, MAX_STACK_DOMAINS, normalizePublicDomain } from "../src/lib/manifest.mjs";

export function extractDomainsFromManifestText(content, filenameHint = "") {
  return manifestMatches(content, filenameHint).map((match) => match.domain);
}

function parseBool(value, fallback) {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string" || value.trim() === "") return fallback;
  const lower = value.trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  return fallback;
}

export function parseGateConfig(env = process.env, argv = process.argv.slice(2)) {
  const apiBase = (env.BOOMER_API_BASE || env.INPUT_API_BASE || "https://boomerindex.com")
    .trim()
    .replace(/\/+$/, "");

  const rawDomains =
    argv.length > 0 ? argv.join(",") : env.INPUT_DOMAINS || env.BOOMER_DOMAINS || "";
  const domains = rawDomains
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const rawManifests = env.INPUT_MANIFEST_FILES || env.BOOMER_MANIFEST_FILES || "";
  const manifestFiles = rawManifests
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const rawMax = env.INPUT_MAX_SCORE || env.BOOMER_MAX_SCORE || "60";
  const parsedMax = Number(rawMax);
  const maxScore = Number.isFinite(parsedMax)
    ? Math.max(0, Math.min(100, Math.round(parsedMax)))
    : 60;

  return {
    apiBase,
    domains,
    manifestFiles,
    maxScore,
    blockBreached: parseBool(env.INPUT_BLOCK_BREACHED ?? env.BOOMER_BLOCK_BREACHED, false),
    blockActiveCritical: parseBool(
      env.INPUT_BLOCK_ACTIVE_CRITICAL ?? env.BOOMER_BLOCK_ACTIVE_CRITICAL,
      true,
    ),
    blockCriticalSubprocessor: parseBool(
      env.INPUT_BLOCK_CRITICAL_SUBPROCESSOR ?? env.BOOMER_BLOCK_CRITICAL_SUBPROCESSOR,
      false,
    ),
    failOnUnscored: parseBool(env.INPUT_FAIL_ON_UNSCORED ?? env.BOOMER_FAIL_ON_UNSCORED, false),
    summaryFile: env.GITHUB_STEP_SUMMARY || "",
    outputFile: env.GITHUB_OUTPUT || "",
  };
}

export function formatGateStepSummary(audit) {
  const headline = audit.markdownReport || "### Boomer Index Stack Audit";
  return `${headline}\n`;
}

// A response may come from an older or partially upgraded API. Require
// enough evidence to reproduce every approval, even if the top-level flag is true.
function confirmedDecision(vendor, config, generatedAt) {
  if (
    typeof vendor?.pass !== "boolean" ||
    vendor.unavailable === true ||
    !Array.isArray(vendor.reasons) ||
    !vendor.reasons.every((reason) => typeof reason === "string")
  )
    return false;
  if (!vendor.pass) return true;
  if (vendor.scored === false) {
    return (
      !config.failOnUnscored &&
      vendor.score === null &&
      vendor.incomplete === true &&
      vendor.methodVersion === null &&
      vendor.researchedAt === null
    );
  }
  const pool = vendor.rankPool;
  return (
    vendor.scored === true &&
    vendor.incomplete === false &&
    vendor.unavailable === false &&
    vendor.scoreBasis === "percentile" &&
    typeof vendor.methodVersion === "string" &&
    vendor.methodVersion.length > 0 &&
    pool?.methodVersion === vendor.methodVersion &&
    Number.isSafeInteger(pool.size) &&
    pool.size >= 2 &&
    freshPool(pool.asOf, generatedAt) &&
    Number.isInteger(vendor.score) &&
    vendor.score >= 0 &&
    vendor.score <= config.maxScore &&
    (!config.blockBreached || vendor.breached === false) &&
    (config.blockActiveCritical === false || ["review", "none"].includes(vendor.incidentLevel)) &&
    (!config.blockCriticalSubprocessor ||
      (Array.isArray(vendor.breachedSubprocessors) &&
        vendor.breachedSubprocessors.every((v) => v && v.severity !== "critical")))
  );
}

export async function runBoomerGate({
  config = parseGateConfig(),
  fetchImpl = globalThis.fetch,
  readFile = (file) => readFileSync(file, "utf8"),
  writeSummary = (file, text) => appendFileSync(file, text, "utf8"),
  writeOutput = (file, text) => appendFileSync(file, text, "utf8"),
  log = console.log,
  errorLog = console.error,
} = {}) {
  const merged = (config.domains || []).map(normalizePublicDomain);
  if (merged.some((domain) => !domain)) {
    errorLog("boomer-gate: one or more explicit domains are invalid.");
    return { exitCode: 1, audit: null };
  }
  for (const file of config.manifestFiles || []) {
    try {
      const content = readFile(file);
      const matches = extractDomainsFromManifestText(content, file);
      if (!matches.length) {
        errorLog(
          "boomer-gate: no supported vendors detected in " +
            file +
            ". Check this manifest before approving.",
        );
        return { exitCode: 1, audit: null };
      }
      merged.push(...matches);
    } catch {
      errorLog("boomer-gate: could not read manifest " + file + ".");
      return { exitCode: 1, audit: null };
    }
  }
  const domains = [...new Set(merged)];
  if (domains.length > MAX_STACK_DOMAINS) {
    errorLog(
      "boomer-gate: " +
        domains.length +
        " vendors exceed the " +
        MAX_STACK_DOMAINS +
        " vendor limit. Split them into separate checks. No vendors were audited.",
    );
    return { exitCode: 1, audit: null };
  }

  if (!domains.length) {
    errorLog(
      "boomer-gate: provide at least one domain via INPUT_DOMAINS, INPUT_MANIFEST_FILES, or CLI args.",
    );
    return { exitCode: 1, audit: null };
  }

  let res;
  try {
    res = await fetchImpl(`${config.apiBase}/api/public/v1/audit`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        domains,
        maxScore: config.maxScore,
        blockBreached: config.blockBreached,
        blockActiveCritical: config.blockActiveCritical ?? true,
        blockCriticalSubprocessor: config.blockCriticalSubprocessor,
        failOnUnscored: config.failOnUnscored,
      }),
    });
  } catch (err) {
    errorLog(`boomer-gate: request failed: ${err instanceof Error ? err.message : String(err)}`);
    return { exitCode: 1, audit: null };
  }

  let payload;
  try {
    payload = await res.json();
  } catch {
    errorLog(`boomer-gate: invalid JSON response (HTTP ${res.status}).`);
    return { exitCode: 1, audit: null };
  }

  if (!res.ok || !payload?.ok) {
    errorLog(`boomer-gate: API error (HTTP ${res.status}): ${payload?.message || "unknown error"}`);
    return { exitCode: 1, audit: null };
  }

  if (config.blockActiveCritical !== false && payload.policy?.blockActiveCritical !== true) {
    errorLog("boomer-gate: API did not acknowledge the requested active-critical policy.");
    return { exitCode: 1, audit: null };
  }
  const generatedAt = Date.parse(payload.generatedAt);
  const returned = new Set(
    Array.isArray(payload.vendors) ? payload.vendors.map((v) => v?.domain) : [],
  );
  if (
    payload.requestedCount !== domains.length ||
    returned.size !== domains.length ||
    !Array.isArray(payload.vendors) ||
    payload.vendors.length !== domains.length ||
    domains.some((domain) => !returned.has(domain)) ||
    typeof payload.overallPass !== "boolean" ||
    !(Math.abs(Date.now() - generatedAt) < RANK_POOL_CACHE_TTL_MS) ||
    payload.vendors.some((v) => !confirmedDecision(v, config, generatedAt)) ||
    payload.passCount !== payload.vendors.filter((v) => v.pass).length ||
    payload.policy?.allowIncomplete !== false ||
    payload.overallPass !== payload.vendors.every((v) => v.pass) ||
    (config.blockCriticalSubprocessor && payload.policy?.blockCriticalSubprocessor !== true) ||
    (config.blockBreached && payload.policy?.blockBreached !== true) ||
    (config.failOnUnscored && payload.policy?.failOnUnscored !== true) ||
    payload.policy?.maxScore !== config.maxScore
  ) {
    errorLog(
      "boomer-gate: the API did not confirm complete vendor coverage and the requested policy.",
    );
    return { exitCode: 1, audit: null };
  }
  const failedDomains = payload.vendors.filter((v) => !v.pass).map((v) => v.domain);

  log(
    `Boomer Index Stack Audit: ${payload.overallPass ? "PASS" : "FAIL"} ` +
      `(${payload.passCount}/${payload.requestedCount} passed, avg=${payload.stackScore ?? "n/a"}, breached=${payload.breachedCount})`,
  );
  for (const v of payload.vendors || []) {
    const score =
      v.score == null
        ? "Unscored"
        : v.scoreBasis === "percentile"
          ? "percentile " + v.score
          : v.score + " raw points";
    log(
      `  - ${v.pass ? "PASS" : "FAIL"} ${v.domain}: ${score}${v.reasons?.length ? ` (${v.reasons.join("; ")})` : ""}`,
    );
  }

  if (config.summaryFile) {
    writeSummary(config.summaryFile, formatGateStepSummary(payload));
  }

  if (config.outputFile) {
    const lines = [
      `pass=${String(Boolean(payload.overallPass))}`,
      `stack-score=${payload.stackScore === null || payload.stackScore === undefined ? "" : String(payload.stackScore)}`,
      `worst-score=${payload.worstScore === null || payload.worstScore === undefined ? "" : String(payload.worstScore)}`,
      `breached-count=${String(payload.breachedCount ?? 0)}`,
      `failed-domains=${failedDomains.join(",")}`,
    ].join("\n");
    writeOutput(config.outputFile, `${lines}\n`);
  }

  return { exitCode: payload.overallPass ? 0 : 1, audit: payload };
}

const isDirectRun =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  const { exitCode } = await runBoomerGate();
  process.exitCode = exitCode;
}
