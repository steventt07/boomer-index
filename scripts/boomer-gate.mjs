import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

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

  const rawMax = env.INPUT_MAX_SCORE || env.BOOMER_MAX_SCORE || "60";
  const parsedMax = Number(rawMax);
  const maxScore = Number.isFinite(parsedMax)
    ? Math.max(0, Math.min(100, Math.round(parsedMax)))
    : 60;

  return {
    apiBase,
    domains,
    maxScore,
    blockBreached: parseBool(env.INPUT_BLOCK_BREACHED ?? env.BOOMER_BLOCK_BREACHED, true),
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

export async function runBoomerGate({
  config = parseGateConfig(),
  fetchImpl = globalThis.fetch,
  writeSummary = (file, text) => appendFileSync(file, text, "utf8"),
  writeOutput = (file, text) => appendFileSync(file, text, "utf8"),
  log = console.log,
  errorLog = console.error,
} = {}) {
  if (!config.domains.length) {
    errorLog("boomer-gate: provide at least one domain via INPUT_DOMAINS or CLI args.");
    return { exitCode: 1, audit: null };
  }

  let res;
  try {
    res = await fetchImpl(`${config.apiBase}/api/public/v1/audit`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        domains: config.domains,
        maxScore: config.maxScore,
        blockBreached: config.blockBreached,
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

  const failedDomains = (payload.vendors || []).filter((v) => !v.pass).map((v) => v.domain);

  log(
    `Boomer Index Stack Audit: ${payload.overallPass ? "PASS" : "FAIL"} ` +
      `(${payload.passCount}/${payload.requestedCount} passed, avg=${payload.stackScore ?? "n/a"}, breached=${payload.breachedCount})`,
  );
  for (const v of payload.vendors || []) {
    const score = v.score !== null && v.score !== undefined ? `${v.score}/100` : "Unscored";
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
