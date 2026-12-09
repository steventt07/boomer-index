import { MAX_STACK_DOMAINS } from "./stack-audit";
import { normalizePublicDomain } from "./trust-policy";

export type VendorMatch = {
  domain: string;
  sourceKind: "package.json" | "python" | "env_keys" | "domain";
  matchedToken: string;
};

export type ExtractStackResult = {
  domains: string[];
  matches: VendorMatch[];
};

const NPM_PREFIX_RULES: ReadonlyArray<[string, string]> = [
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

const NPM_EXACT_MAP: Record<string, string> = {
  stripe: "stripe.com",
  openai: "openai.com",
  "dd-trace": "datadoghq.com",
  "datadog-metrics": "datadoghq.com",
  twilio: "twilio.com",
  algoliasearch: "algolia.com",
  "posthog-js": "posthog.com",
  "posthog-node": "posthog.com",
  "launchdarkly-js-client-sdk": "launchdarkly.com",
  "launchdarkly-node-server-sdk": "launchdarkly.com",
  "aws-sdk": "amazon.com",
  "snowflake-sdk": "snowflake.com",
  plaid: "plaid.com",
  resend: "resend.com",
  mongodb: "mongodb.com",
  mongoose: "mongodb.com",
  mixpanel: "mixpanel.com",
  "mixpanel-browser": "mixpanel.com",
  intercom: "intercom.com",
  "intercom-client": "intercom.com",
  jsforce: "salesforce.com",
  cloudflare: "cloudflare.com",
  wrangler: "cloudflare.com",
  "cohere-ai": "cohere.com",
  replicate: "replicate.com",
  "docusign-esign": "docusign.com",
  zendesk: "zendesk.com",
  "node-zendesk": "zendesk.com",
  pagerduty: "pagerduty.com",
  newrelic: "newrelic.com",
  "splunk-sdk": "splunk.com",
  snyk: "snyk.io",
  "figma-api": "figma.com",
  dropbox: "dropbox.com",
  "box-node-sdk": "box.com",
  asana: "asana.com",
};

const PYTHON_EXACT_MAP: Record<string, string> = {
  stripe: "stripe.com",
  openai: "openai.com",
  anthropic: "anthropic.com",
  supabase: "supabase.com",
  boto3: "amazon.com",
  botocore: "amazon.com",
  "sentry-sdk": "sentry.io",
  datadog: "datadoghq.com",
  ddtrace: "datadoghq.com",
  "snowflake-connector-python": "snowflake.com",
  twilio: "twilio.com",
  "plaid-python": "plaid.com",
  pinecone: "pinecone.io",
  "pinecone-client": "pinecone.io",
  resend: "resend.com",
  posthog: "posthog.com",
  algoliasearch: "algolia.com",
  pymongo: "mongodb.com",
  cohere: "cohere.com",
  mistralai: "mistral.ai",
  "huggingface-hub": "huggingface.co",
  replicate: "replicate.com",
  "slack-sdk": "slack.com",
  "hubspot-api-client": "hubspot.com",
  "simple-salesforce": "salesforce.com",
  newrelic: "newrelic.com",
  "launchdarkly-server-sdk": "launchdarkly.com",
  cloudflare: "cloudflare.com",
  okta: "okta.com",
};

const PYTHON_PREFIX_RULES: ReadonlyArray<[string, string]> = [
  ["google-cloud-", "google.com"],
  ["azure-", "microsoft.com"],
];

const ENV_KEY_PREFIX_RULES: ReadonlyArray<[string, string]> = [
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
  ["FASTLY_", "fastly.com"],
  ["AKAMAI_", "akamai.com"],
  ["DOCUSIGN_", "docusign.com"],
  ["PAYPAL_", "paypal.com"],
  ["ADYEN_", "adyen.com"],
  ["MAILCHIMP_", "mailchimp.com"],
  ["BRAZE_", "braze.com"],
  ["DROPBOX_", "dropbox.com"],
  ["BOX_", "box.com"],
  ["ASANA_", "asana.com"],
  ["GITLAB_", "gitlab.com"],
  ["GRAFANA_", "grafana.com"],
  ["SNYK_", "snyk.io"],
];

function matchNpmPackage(pkgName: string): string | null {
  const lower = pkgName.trim().toLowerCase();
  if (!lower) return null;
  if (NPM_EXACT_MAP[lower]) return NPM_EXACT_MAP[lower]!;
  for (const [prefix, domain] of NPM_PREFIX_RULES) {
    if (lower.startsWith(prefix)) return domain;
  }
  return null;
}

function matchPythonPackage(pkgName: string): string | null {
  const normalized = pkgName.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;
  if (PYTHON_EXACT_MAP[normalized]) return PYTHON_EXACT_MAP[normalized]!;
  for (const [prefix, domain] of PYTHON_PREFIX_RULES) {
    if (normalized.startsWith(prefix)) return domain;
  }
  return null;
}

function matchEnvKey(keyName: string): string | null {
  const upper = keyName.trim().toUpperCase();
  if (!upper) return null;
  for (const [prefix, domain] of ENV_KEY_PREFIX_RULES) {
    if (prefix.endsWith("_")) {
      if (upper.startsWith(prefix)) return domain;
    } else if (upper === prefix || upper.startsWith(prefix)) {
      return domain;
    }
  }
  return null;
}

function addMatch(
  matches: VendorMatch[],
  seenDomains: Set<string>,
  domain: string,
  sourceKind: VendorMatch["sourceKind"],
  matchedToken: string,
): void {
  if (seenDomains.has(domain) || seenDomains.size >= MAX_STACK_DOMAINS) return;
  seenDomains.add(domain);
  matches.push({ domain, sourceKind, matchedToken });
}

function extractFromPackageJson(
  content: string,
  matches: VendorMatch[],
  seenDomains: Set<string>,
): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  const depFields = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
  let foundAnyDepBlock = false;

  for (const field of depFields) {
    const block = obj[field];
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    foundAnyDepBlock = true;
    for (const pkg of Object.keys(block as Record<string, unknown>)) {
      const domain = matchNpmPackage(pkg);
      if (domain) addMatch(matches, seenDomains, domain, "package.json", pkg);
    }
  }
  return foundAnyDepBlock;
}

function extractFromPython(
  content: string,
  filenameHint: string,
  matches: VendorMatch[],
  seenDomains: Set<string>,
): void {
  const isToml =
    filenameHint.toLowerCase().endsWith(".toml") || /\[project\]|\[tool\.poetry\]/i.test(content);
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.split("#")[0]?.trim() ?? "";
    if (!line || line.startsWith("-") || line.startsWith("[")) continue;
    if (isToml) {
      // Matches quoted dependency entries like `"stripe>=5.0",` or poetry keys `openai = "^1.0"`.
      const quoted = [...line.matchAll(/"([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?/g)];
      for (const m of quoted) {
        const domain = m[1] ? matchPythonPackage(m[1]) : null;
        if (domain) addMatch(matches, seenDomains, domain, "python", m[1]!);
      }
      const poetry = line.match(/^([A-Za-z0-9_.-]+)\s*=/);
      if (poetry?.[1]) {
        const domain = matchPythonPackage(poetry[1]);
        if (domain) addMatch(matches, seenDomains, domain, "python", poetry[1]);
      }
      continue;
    }

    const reqMatch = line.match(/^([A-Za-z0-9_.-]+)/);
    if (reqMatch?.[1]) {
      const domain = matchPythonPackage(reqMatch[1]);
      if (domain) addMatch(matches, seenDomains, domain, "python", reqMatch[1]);
    }
  }
}

export function extractVendorsFromManifest(content: string, filenameHint = ""): ExtractStackResult {
  const matches: VendorMatch[] = [];
  const seenDomains = new Set<string>();
  const hint = filenameHint.trim().toLowerCase();

  if (hint.endsWith("package.json") || content.trim().startsWith("{")) {
    const parsedJson = extractFromPackageJson(content, matches, seenDomains);
    if (parsedJson) {
      return { domains: matches.map((m) => m.domain), matches };
    }
  }

  // Extract env key names strictly BEFORE `=`; secret values after `=` are never inspected or stored.
  const lines = content.split(/\r?\n/);
  const envKeyMatches = [];
  for (const rawLine of lines) {
    const clean = rawLine.trim().replace(/^export\s+/i, "");
    if (!clean || clean.startsWith("#")) continue;
    const eqIdx = clean.indexOf("=");
    if (eqIdx > 0) {
      const keyPart = clean.slice(0, eqIdx).trim();
      if (/^[A-Z][A-Z0-9_]{2,}$/.test(keyPart)) {
        envKeyMatches.push(keyPart);
      }
    }
  }

  if (hint.includes(".env") || envKeyMatches.length > 0) {
    for (const keyName of envKeyMatches) {
      const domain = matchEnvKey(keyName);
      if (domain) addMatch(matches, seenDomains, domain, "env_keys", keyName);
    }
  }

  if (
    hint.endsWith("requirements.txt") ||
    hint.endsWith(".toml") ||
    !hint ||
    hint.endsWith(".txt")
  ) {
    extractFromPython(content, hint, matches, seenDomains);
  }

  // Plain domain / URL fallback tokens (only when line isn't an `KEY=SECRET` env assignment).
  for (const rawLine of lines) {
    const clean = rawLine.trim();
    if (!clean || clean.startsWith("#")) continue;
    if (/^(?:export\s+)?[A-Z][A-Z0-9_]{2,}=/.test(clean)) continue;
    for (const token of clean.split(/[\s,;]+/)) {
      const domain = normalizePublicDomain(token);
      if (domain) addMatch(matches, seenDomains, domain, "domain", token);
    }
  }

  return {
    domains: matches.map((m) => m.domain),
    matches,
  };
}
