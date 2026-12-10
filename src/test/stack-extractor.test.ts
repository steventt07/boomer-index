import { describe, expect, it } from "vitest";
import { MAX_STACK_DOMAINS } from "@/lib/stack-audit";
import { extractVendorsFromManifest } from "@/lib/stack-extractor";

describe("local manifest vendor auto-extraction", () => {
  it("extracts SaaS SDK vendors from package.json dependencies", () => {
    const pkg = JSON.stringify({
      name: "demo-app",
      dependencies: {
        stripe: "^14.0.0",
        "@supabase/supabase-js": "^2.0.0",
        "@anthropic-ai/sdk": "^0.24.0",
        "react-router": "^7.0.0",
      },
      devDependencies: {
        "@sentry/react": "^8.0.0",
        vitest: "^4.0.0",
      },
    });
    const res = extractVendorsFromManifest(pkg, "package.json");
    expect(res.domains).toEqual(["stripe.com", "supabase.com", "anthropic.com", "sentry.io"]);
    expect(res.matches.every((m) => m.sourceKind === "package.json")).toBe(true);
  });

  it("extracts Python SaaS packages from requirements.txt and pyproject.toml", () => {
    const reqs = `
# production dependencies
openai==1.30.0
boto3>=1.34
google-cloud-storage==2.16.0
fastapi==0.111.0
    `;
    expect(extractVendorsFromManifest(reqs, "requirements.txt").domains).toEqual([
      "openai.com",
      "amazon.com",
      "google.com",
    ]);

    const toml = `
[project]
dependencies = [
  "anthropic>=0.25",
  "plaid-python==14.0.0",
]
    `;
    expect(extractVendorsFromManifest(toml, "pyproject.toml").domains).toEqual([
      "anthropic.com",
      "plaid.com",
    ]);
  });

  it("inspects ONLY .env key prefixes before '=' and never stores or returns secret values", () => {
    const secretVal = ["sk", "live", "SUPER_SECRET_DO_NOT_LEAK_12345"].join("_");
    const envFile = `
# local secrets
STRIPE_SECRET_KEY=${secretVal}
OPENAI_API_KEY=sk-proj-another-secret-value
UNKNOWN_LOCAL_FLAG=cloudflare.com
DD_API_KEY=datadog_secret_xyz
export RESEND_API_KEY=re_secret_abc
    `;
    const res = extractVendorsFromManifest(envFile, ".env");
    expect(res.domains).toEqual(["stripe.com", "openai.com", "datadoghq.com", "resend.com"]);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain(secretVal);
    expect(serialized).not.toContain("sk-proj-another-secret-value");
    expect(serialized).not.toContain("datadog_secret_xyz");
    expect(serialized).not.toContain("re_secret_abc");
    expect(res.matches.map((m) => m.matchedToken)).toEqual([
      "STRIPE_SECRET_KEY",
      "OPENAI_API_KEY",
      "DD_API_KEY",
      "RESEND_API_KEY",
    ]);
  });

  it("deduplicates domains across mixed inputs and caps at MAX_STACK_DOMAINS", () => {
    const domains = Array.from({ length: 40 }, (_, i) => `vendor${i}.com`).join("\n");
    const res = extractVendorsFromManifest(
      `stripe.com\nhttps://www.stripe.com\n${domains}`,
      "vendors.txt",
    );
    expect(res.domains[0]).toBe("stripe.com");
    expect(res.domains).toHaveLength(MAX_STACK_DOMAINS);
  });
});
