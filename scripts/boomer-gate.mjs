import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const NPM_PREFIX_RULES = [
  ["@stripe/", "stripe.com"],
  ["@supabase/", "supabase.com"],
  ["@anthropic-ai/", "anthropic.com"],
  ["@sentry/", "sentry.io"],
  ["@datadog/", "datadoghq.com"],
  ["@okta/", "okta.com"],
  ["@launchdarkly/", "launchdarkly.com"],
  ["@aws-sdk/", "amazon.com"],
  ["@google-cloud/", "google.com"],
  ["@azure/", "microsoft.com"],
  ["@upstash/", "upstash.com"],
  ["@pinecone-database/", "pinecone.io"],
  ["@neondatabase/", "neon.tech"],
  ["@amplitude/", "amplitude.com"],
  ["@hubspot/", "hubspot.com"],
  ["@vercel/", "vercel.com"],
  ["@cloudflare/", "cloudflare.com"],
  ["@elastic/", "elastic.co"],
  ["@octokit/", "github.com"],
  ["@huggingface/", "huggingface.co"],
  ["@paypal/", "paypal.com"],
  ["@adyen/", "adyen.com"],
  ["@mailchimp/", "mailchimp.com"],
  ["@braze/", "braze.com"],
  ["@slack/", "slack.com"],
  ["@confluentinc/", "confluent.io"],
  ["@planetscale/", "planetscale.com"],
  ["@linear/", "linear.app"],
  ["@notionhq/", "notion.so"],
  ["@mistralai/", "mistral.ai"],
  ["@mixpanel/", "mixpanel.com"],
  ["@algolia/", "algolia.com"],
];

const PACKAGE_EXACT = {
  stripe: "stripe.com",
  openai: "openai.com",
  anthropic: "anthropic.com",
  supabase: "supabase.com",
  "dd-trace": "datadoghq.com",
  ddtrace: "datadoghq.com",
  datadog: "datadoghq.com",
  "sentry-sdk": "sentry.io",
  boto3: "amazon.com",
  botocore: "amazon.com",
  "aws-sdk": "amazon.com",
  twilio: "twilio.com",
  algoliasearch: "algolia.com",
  "posthog-js": "posthog.com",
  "posthog-node": "posthog.com",
  posthog: "posthog.com",
  "snowflake-sdk": "snowflake.com",
  "snowflake-connector-python": "snowflake.com",
  plaid: "plaid.com",
  "plaid-python": "plaid.com",
  resend: "resend.com",
  mongodb: "mongodb.com",
  mongoose: "mongodb.com",
  pymongo: "mongodb.com",
  mixpanel: "mixpanel.com",
  intercom: "intercom.com",
  jsforce: "salesforce.com",
  "simple-salesforce": "salesforce.com",
  cloudflare: "cloudflare.com",
  wrangler: "cloudflare.com",
  "cohere-ai": "cohere.com",
  cohere: "cohere.com",
  replicate: "replicate.com",
  mistralai: "mistral.ai",
  "huggingface-hub": "huggingface.co",
  pinecone: "pinecone.io",
  "pinecone-client": "pinecone.io",
  "slack-sdk": "slack.com",
  zendesk: "zendesk.com",
  pagerduty: "pagerduty.com",
  newrelic: "newrelic.com",
  snyk: "snyk.io",
  okta: "okta.com",
};

const ENV_KEY_PREFIXES = [
  ["STRIPE_", "stripe.com"],
  ["OPENAI_", "openai.com"],
  ["ANTHROPIC_", "anthropic.com"],
  ["SUPABASE_", "supabase.com"],
  ["CLOUDFLARE_", "cloudflare.com"],
  ["AWS_", "amazon.com"],
  ["SENTRY_", "sentry.io"],
  ["DATADOG_", "datadoghq.com"],
  ["DD_API_KEY", "datadoghq.com"],
  ["OKTA_", "okta.com"],
  ["TWILIO_", "twilio.com"],
  ["SNOWFLAKE_", "snowflake.com"],
  ["ALGOLIA_", "algolia.com"],
  ["POSTHOG_", "posthog.com"],
  ["RESEND_", "resend.com"],
  ["PLAID_", "plaid.com"],
  ["VERCEL_", "vercel.com"],
  ["UPSTASH_", "upstash.com"],
  ["PINECONE_", "pinecone.io"],
  ["NEON_", "neon.tech"],
  ["GITHUB_", "github.com"],
  ["SLACK_", "slack.com"],
  ["HUBSPOT_", "hubspot.com"],
  ["SALESFORCE_", "salesforce.com"],
  ["ZENDESK_", "zendesk.com"],
  ["PAGERDUTY_", "pagerduty.com"],
  ["LINEAR_", "linear.app"],
  ["NOTION_", "notion.so"],
  ["INTERCOM_", "intercom.com"],
  ["MIXPANEL_", "mixpanel.com"],
  ["AMPLITUDE_", "amplitude.com"],
  ["LAUNCHDARKLY_", "launchdarkly.com"],
  ["MONGO", "mongodb.com"],
  ["NEW_RELIC_", "newrelic.com"],
  ["COHERE_", "cohere.com"],
  ["MISTRAL_", "mistral.ai"],
  ["REPLICATE_", "replicate.com"],
  ["HUGGINGFACE_", "huggingface.co"],
  ["HF_TOKEN", "huggingface.co"],
  ["DATABRICKS_", "databricks.com"],
  ["CONFLUENT_", "confluent.io"],
  ["SPLUNK_", "splunk.com"],
  ["SNYK_", "snyk.io"],
];

function matchPkg(pkgName) {
  const clean = pkgName.trim().toLowerCase().replace(/_/g, "-");
  if (!clean) return null;
  if (PACKAGE_EXACT[pkgName.trim().toLowerCase()]) {
    return PACKAGE_EXACT[pkgName.trim().toLowerCase()];
  }
  if (PACKAGE_EXACT[clean]) return PACKAGE_EXACT[clean];
  for (const [prefix, domain] of NPM_PREFIX_RULES) {
    if (clean.startsWith(prefix)) return domain;
  }
  if (clean.startsWith("google-cloud-")) return "google.com";
  if (clean.startsWith("azure-")) return "microsoft.com";
  return null;
}

export function extractDomainsFromManifestText(content, filenameHint = "") {
  const domains = [];
  const seen = new Set();
  const add = (domain) => {
    if (!domain || seen.has(domain) || seen.size >= 25) return;
    seen.add(domain);
    domains.push(domain);
  };

  const hint = filenameHint.trim().toLowerCase();
  if (hint.endsWith("package.json") || content.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const field of [
          "dependencies",
          "devDependencies",
          "peerDependencies",
          "optionalDependencies",
        ]) {
          const block = parsed[field];
          if (!block || typeof block !== "object" || Array.isArray(block)) continue;
          for (const pkg of Object.keys(block)) {
            add(matchPkg(pkg));
          }
        }
        return domains;
      }
    } catch {
      // Fall through to line parsing.
    }
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const clean = rawLine.split("#")[0]?.trim() || "";
    if (!clean || clean.startsWith("[")) continue;
    const eqIdx = clean.indexOf("=");
    if (eqIdx > 0) {
      const keyPart = clean
        .slice(0, eqIdx)
        .trim()
        .replace(/^export\s+/i, "")
        .toUpperCase();
      if (/^[A-Z][A-Z0-9_]{2,}$/.test(keyPart)) {
        for (const [prefix, domain] of ENV_KEY_PREFIXES) {
          if (keyPart.startsWith(prefix)) add(domain);
        }
        continue;
      }
    }
    const quoted = [...clean.matchAll(/"([A-Za-z0-9_.-]+)/g)].map((m) => m[1]);
    for (const q of quoted) add(matchPkg(q));
    const reqMatch = clean.match(/^([A-Za-z0-9_.-]+)/);
    if (reqMatch?.[1]) add(matchPkg(reqMatch[1]));
  }
  return domains;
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

export async function runBoomerGate({
  config = parseGateConfig(),
  fetchImpl = globalThis.fetch,
  readFile = (file) => readFileSync(file, "utf8"),
  writeSummary = (file, text) => appendFileSync(file, text, "utf8"),
  writeOutput = (file, text) => appendFileSync(file, text, "utf8"),
  log = console.log,
  errorLog = console.error,
} = {}) {
  const merged = [...(config.domains || [])];
  for (const file of config.manifestFiles || []) {
    try {
      const content = readFile(file);
      for (const d of extractDomainsFromManifestText(content, file)) {
        if (!merged.includes(d)) merged.push(d);
      }
    } catch (err) {
      errorLog(
        `boomer-gate: could not read manifest '${file}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const domains = [...new Set(merged)].slice(0, 25);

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
