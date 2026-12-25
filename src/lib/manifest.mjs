// Dependency-free so that the composite Action and the browser run the same parser.
export const MAX_STACK_DOMAINS = 25;
const CLEAN_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

export function normalizePublicDomain(raw) {
  if (!raw) return null;
  const cleaned =
    raw
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, "")
      .replace(/^www\./, "")
      .split(/[/?#]/)[0]
      ?.replace(/\.$/, "") ?? "";
  if (!cleaned || cleaned.length > 253 || !CLEAN_DOMAIN_RE.test(cleaned)) {
    return null;
  }
  return cleaned;
}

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

const NPM_EXACT_MAP = {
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

const PYTHON_EXACT_MAP = {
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

const PYTHON_PREFIX_RULES = [
  ["google-cloud-", "google.com"],
  ["azure-", "microsoft.com"],
];

const ENV_KEY_PREFIX_RULES = [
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

function matchNpmPackage(pkgName) {
  const lower = pkgName.trim().toLowerCase();
  if (!lower) return null;
  if (Object.hasOwn(NPM_EXACT_MAP, lower)) return NPM_EXACT_MAP[lower];
  for (const [prefix, domain] of NPM_PREFIX_RULES) {
    if (lower.startsWith(prefix)) return domain;
  }
  return null;
}

function matchPythonPackage(pkgName) {
  const normalized = pkgName.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;
  if (Object.hasOwn(PYTHON_EXACT_MAP, normalized)) return PYTHON_EXACT_MAP[normalized];
  for (const [prefix, domain] of PYTHON_PREFIX_RULES) {
    if (normalized.startsWith(prefix)) return domain;
  }
  return null;
}

function matchEnvKey(keyName) {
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

// A named environment file is always keys-only, even when its values look like JSON.
export function manifestMatches(content, filenameHint = "") {
  const filename = filenameHint.toLowerCase().trim().split(/[\\/]/).pop() ?? "";
  const env = /(?:^|[.-])env(?:$|[.-])/.test(filename);
  const toml =
    filename.endsWith(".toml") || (!filename && /^\s*\[(?:project|tool\.poetry)\]/m.test(content));
  const requirements = /requirements(?:[._-].*)?\.txt$/.test(filename);
  const seen = new Set();
  const matches = [];
  function add(domain, sourceKind, matchedToken) {
    if (domain && !seen.has(domain)) {
      seen.add(domain);
      matches.push({ domain, sourceKind, matchedToken });
    }
  }
  if (!env && (filename === "package.json" || (!filename && content.trim().startsWith("{")))) {
    let pkg;
    try {
      pkg = JSON.parse(content);
    } catch {
      return [];
    }
    for (const name of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ]) {
      const block = pkg?.[name];
      if (block && typeof block === "object" && !Array.isArray(block)) {
        for (const dep of Object.keys(block)) add(matchNpmPackage(dep), "package.json", dep);
      }
    }
    return matches;
  }
  const python = (dep) => add(matchPythonPackage(dep), "python", dep);
  let section = "";
  let inArray = false;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (toml && !env) {
      const header = line.match(/^\[([^\]]+)\]/);
      if (header) {
        section = header[1];
        inArray = false;
        continue;
      }
      if (/^tool\.poetry\.(?:group\.[^.]+\.)?(?:dev-)?dependencies$/.test(section)) {
        const key = line.match(/^["']?([\w.-]+)["']?\s*=/);
        if (key) python(key[1]);
        continue;
      }
      if (
        !inArray &&
        ((section === "project" && /^dependencies\s*=\s*\[/.test(line)) ||
          (["project.optional-dependencies", "dependency-groups"].includes(section) &&
            /=\s*\[/.test(line)))
      )
        inArray = true;
      if (inArray) {
        const value = line.split("#")[0];
        for (const m of value.matchAll(/["']([\w.-]+)(?:\[[^\]]*\])?[^"']*["']/g)) python(m[1]);
        if (value.trimEnd().endsWith("]")) inArray = false;
      }
      continue;
    }
    const assignment = line.match(/^(?:export\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=(?!=)/);
    if (env || (!requirements && assignment)) {
      if (assignment) add(matchEnvKey(assignment[1]), "env_keys", assignment[1]);
      continue;
    }
    const dep = line.match(/^([\w.-]+)(?:\[[^\]]*\])?(?=\s|[~!=<>;@]|$)/);
    if (dep && (requirements || !filename || filename.endsWith(".txt"))) python(dep[1]);
    if (requirements || line.includes("=")) continue;
    for (const token of line.split(/[\s,;]+/)) {
      const domain = normalizePublicDomain(token);
      if (domain) add(domain, "domain", domain);
    }
  }
  return matches;
}
