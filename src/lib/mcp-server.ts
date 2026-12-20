import { companyCohortBadges } from "./company-badges";
import type { PublicFeedData } from "./feeds";
import { CURRENT_METHOD_VERSION } from "./history";
import type { LiveHygieneAuditResponse } from "./hygiene.server";
import { ALL_INDUSTRIES, type IndustryFilter } from "./industry-stats";
import type { LookupResponse } from "./boomer.server";
import { assessEvidence } from "./public-metrics";
import { assessReviewPending, assessThinEvidence } from "./review-pending";
import type { PublicSubprocessors } from "./subprocessors.server";
import type { StackAuditPolicyInput } from "./stack-audit.server";
import type { StackAuditResult } from "./stack-audit";
import type { SupplyChainBlastRadius } from "./supply-chain";
import { evaluateTrustPolicy, normalizePublicDomain, parseTrustPolicyParams } from "./trust-policy";

export const MCP_PROTOCOL_VERSION = "2024-11-05";

export type McpServerDependencies = {
  readCachedLookup: (domain: string) => Promise<LookupResponse>;
  readSubprocessors: (domain: string) => Promise<PublicSubprocessors>;
  readVendorBlastRadius: (
    vendor: string,
    maxHops?: number,
  ) => Promise<SupplyChainBlastRadius | null>;
  readVulnerabilityFeed: (industry?: IndustryFilter) => Promise<PublicFeedData>;
  runStackAudit: (
    rawDomains: string | readonly string[],
    policyParams?: StackAuditPolicyInput,
    origin?: string,
  ) => Promise<
    { ok: true; audit: StackAuditResult } | { ok: false; code: string; message: string }
  >;
  runLiveHygieneAudit: (rawDomain: string) => Promise<LiveHygieneAuditResponse>;
};

export const MCP_TOOLS = [
  {
    name: "lookup_company_score",
    description: `Read cached ${CURRENT_METHOD_VERSION} Boomer Index 0-100 software risk scorecard (higher = more cooked; displayed score is percentile rank among complete v10.10 companies with rawScore stored and returned; base weights: Tool tiers 24% (currently No data pending benchmark source), Security 24%, Rate of change 20%, Agentic 8%, Hygiene 6.4%, Deployment 6.4%, Vulnerabilities 5.6%, Reliability 5.6%; missing metrics reweighted with 2x cap; unknown Rate of change halves count as 100; unknown Agentic checklist checks carry full penalty), 8-metric breakdown, deterministic evidence confidence, review-pending & thin-evidence flags, primary-source provenance, and sub-processor summary for a company domain. Read-only (cached database only; zero paid credits).`,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: {
          type: "string",
          description: "Target company apex domain, e.g. 'stripe.com' or 'cloudflare.com'.",
        },
      },
    },
  },
  {
    name: "verify_domain_trust",
    description:
      "Evaluate whether a vendor domain passes deterministic procurement/agentic guardrails (maxScore threshold, first-party breach policy, optional critical sub-processor block) with evidence confidence & primary-source provenance.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: { type: "string", description: "Target vendor domain, e.g. 'okta.com'." },
        maxScore: {
          type: "number",
          description: "Maximum acceptable Boomer Index score (0-100, default 60).",
        },
        blockBreached: {
          type: "boolean",
          description: "Fail domains with a five-year incident flag (default false).",
        },
        blockActiveCritical: {
          type: "boolean",
          description:
            "Hold for a reviewed, active critical direct incident regardless of score (default true).",
        },
        blockCriticalSubprocessor: {
          type: "boolean",
          description: "Fail domains using a critically breached sub-processor (default false).",
        },
        allowIncomplete: {
          type: "boolean",
          description: "Allow domains without a complete score to pass (default false).",
        },
      },
    },
  },
  {
    name: "get_subprocessor_blast_radius",
    description:
      "Compute N-hop transitive blast radius from a vendor across public sub-processor dependency lists (Hop 1 direct dependents + Hop 2-4 cascading dependents).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["vendor"],
      properties: {
        vendor: {
          type: "string",
          description: "Vendor domain or canonical name, e.g. 'cloudflare.com' or 'Snowflake'.",
        },
        maxHops: {
          type: "number",
          description: "Maximum traversal depth (1-6, default 4).",
        },
      },
    },
  },
  {
    name: "list_daily_hacks",
    description:
      "List recent public security breaches, SEC 8-K cyber filings, Cloudflare Radar Zero Wire / cve.now CVEs, CISA KEV advisories, and HIBP/news incidents tracked on the Boomer Index Daily Hacks feed.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "number", description: "Max items to return (1-50, default 15)." },
        industry: {
          type: "string",
          description: "Optional industry filter (defaults to All industries).",
        },
      },
    },
  },
  {
    name: "audit_vendor_stack",
    description:
      "Batch-evaluate a list of up to 25 vendor domains against Boomer Index risk guardrails, returning stack pass/fail, average score, worst offender, and shared sub-processor single points of failure. Database-only.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domains"],
      properties: {
        domains: {
          type: "array",
          items: { type: "string" },
          description:
            "List of vendor domains (e.g. ['openai.com', 'stripe.com', 'cloudflare.com']).",
        },
        maxScore: {
          type: "number",
          description: "Maximum acceptable Boomer Index score (0-100, default 60).",
        },
        blockBreached: {
          type: "boolean",
          description: "Fail vendors with a five-year incident flag (default false).",
        },
        blockActiveCritical: {
          type: "boolean",
          description:
            "Hold for a reviewed, active critical direct incident regardless of score (default true).",
        },
        blockCriticalSubprocessor: {
          type: "boolean",
          description: "Fail vendors using critically breached sub-processors (default false).",
        },
        failOnUnscored: {
          type: "boolean",
          description: "Fail domains that are not cached/scored yet (default false).",
        },
      },
    },
  },
  {
    name: "check_domain_hygiene",
    description:
      "Run a free passive DNS-over-HTTPS (DMARC, SPF, CAA, DNSSEC AD bit), RFC 9116 /.well-known/security.txt, and optional Cloudflare Radar Post-Quantum TLS hygiene check for any public domain, returning 0-100 penalty score and copy-paste remediation snippets. Zero paid credits.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["domain"],
      properties: {
        domain: {
          type: "string",
          description: "Target public domain, e.g. 'stripe.com' or 'openai.com'.",
        },
      },
    },
  },
] as const;

type JsonRpcId = string | number | null;

export type McpJsonRpcResponse = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

function toolText(payload: unknown, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export async function handleMcpJsonRpc(
  body: unknown,
  deps: McpServerDependencies,
  origin = "https://boomerindex.com",
): Promise<McpJsonRpcResponse | null> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid JSON-RPC request object." },
    };
  }

  const req = body as Record<string, unknown>;
  const id: JsonRpcId =
    typeof req["id"] === "string" || typeof req["id"] === "number" || req["id"] === null
      ? req["id"]
      : null;
  const hasId = "id" in req && req["id"] !== undefined;
  const method = typeof req["method"] === "string" ? req["method"] : "";

  if (req["jsonrpc"] !== "2.0" || !method) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "Request must specify jsonrpc: '2.0' and method." },
    };
  }

  // Notifications carry no id and expect no JSON-RPC response body.
  if (method.startsWith("notifications/") && !hasId) {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: {
          name: "boomer-index-mcp",
          version: "1.0.0",
        },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === "tools/call") {
    const params = asRecord(req["params"]);
    const toolName = typeof params["name"] === "string" ? params["name"] : "";
    const args = asRecord(params["arguments"]);

    if (toolName === "lookup_company_score") {
      const domain = normalizePublicDomain(
        typeof args["domain"] === "string" ? args["domain"] : null,
      );
      if (!domain) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText({ error: "Invalid domain argument. Example: 'stripe.com'." }, true),
        };
      }
      const lookup = await deps.readCachedLookup(domain);
      if (!lookup.ok) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText(
            {
              error: lookup.message,
              domain,
              searchUrl: `${origin.replace(/\/+$/, "")}/?company=${encodeURIComponent(domain)}`,
            },
            true,
          ),
        };
      }
      const subprocessors = await deps.readSubprocessors(domain).catch(() => null);
      const review = assessReviewPending(lookup.result);
      const thin = assessThinEvidence(lookup.result);
      return {
        jsonrpc: "2.0",
        id,
        result: toolText({
          domain,
          result: lookup.result,
          reviewPending: review.pending,
          reviewPendingReasons: review.reasons,
          thinEvidence: thin.thin,
          evidence: assessEvidence(lookup.result),
          cohorts: companyCohortBadges(domain),
          subprocessors,
        }),
      };
    }

    if (toolName === "verify_domain_trust") {
      const domain = normalizePublicDomain(
        typeof args["domain"] === "string" ? args["domain"] : null,
      );
      if (!domain) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText({ error: "Invalid domain argument." }, true),
        };
      }
      const lookup = await deps.readCachedLookup(domain);
      if (!lookup.ok) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText({ error: lookup.message, domain, pass: false }, true),
        };
      }
      const subprocessors = await deps.readSubprocessors(domain).catch(() => null);
      const policy = parseTrustPolicyParams({
        maxScore: typeof args["maxScore"] === "number" ? args["maxScore"] : undefined,
        blockBreached:
          typeof args["blockBreached"] === "boolean" ? args["blockBreached"] : undefined,
        blockActiveCritical: args["blockActiveCritical"] !== false,
        blockCriticalSubprocessor:
          typeof args["blockCriticalSubprocessor"] === "boolean"
            ? args["blockCriticalSubprocessor"]
            : undefined,
        allowIncomplete:
          typeof args["allowIncomplete"] === "boolean" ? args["allowIncomplete"] : undefined,
      });
      const evaluation = evaluateTrustPolicy(lookup.result, subprocessors, policy, origin);
      return {
        jsonrpc: "2.0",
        id,
        result: toolText(evaluation),
      };
    }

    if (toolName === "get_subprocessor_blast_radius") {
      const vendor = typeof args["vendor"] === "string" ? args["vendor"].trim() : "";
      if (!vendor) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText({ error: "Missing vendor argument." }, true),
        };
      }
      const maxHops =
        typeof args["maxHops"] === "number" && Number.isFinite(args["maxHops"])
          ? Math.max(1, Math.min(6, Math.round(args["maxHops"])))
          : 4;
      const radius = await deps.readVendorBlastRadius(vendor, maxHops);
      if (!radius) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText(
            { error: `No mapped supply-chain dependencies found for '${vendor}'.` },
            true,
          ),
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: toolText(radius),
      };
    }

    if (toolName === "list_daily_hacks") {
      const limit =
        typeof args["limit"] === "number" && Number.isFinite(args["limit"])
          ? Math.max(1, Math.min(50, Math.round(args["limit"])))
          : 15;
      const industryRaw = typeof args["industry"] === "string" ? args["industry"].trim() : "";
      const industry = (industryRaw || ALL_INDUSTRIES) as IndustryFilter;
      const feed = await deps.readVulnerabilityFeed(industry);
      return {
        jsonrpc: "2.0",
        id,
        result: toolText({
          lastUpdatedAt: feed.lastUpdatedAt,
          stats: feed.stats,
          items: feed.items.slice(0, limit),
        }),
      };
    }

    if (toolName === "audit_vendor_stack") {
      const rawDomains = Array.isArray(args["domains"])
        ? args["domains"].map((d) => String(d ?? ""))
        : typeof args["domains"] === "string"
          ? args["domains"]
          : "";
      const auditRes = await deps.runStackAudit(
        rawDomains,
        {
          maxScore: typeof args["maxScore"] === "number" ? args["maxScore"] : undefined,
          blockBreached:
            typeof args["blockBreached"] === "boolean" ? args["blockBreached"] : undefined,
          blockActiveCritical: args["blockActiveCritical"] !== false,
          blockCriticalSubprocessor:
            typeof args["blockCriticalSubprocessor"] === "boolean"
              ? args["blockCriticalSubprocessor"]
              : undefined,
          failOnUnscored:
            typeof args["failOnUnscored"] === "boolean" ? args["failOnUnscored"] : undefined,
        },
        origin,
      );
      if (!auditRes.ok) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText({ error: auditRes.message }, true),
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: toolText(auditRes.audit),
      };
    }

    if (toolName === "check_domain_hygiene") {
      const rawDomain = typeof args["domain"] === "string" ? args["domain"] : "";
      const hygieneRes = await deps.runLiveHygieneAudit(rawDomain);
      if (!hygieneRes.ok) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText({ error: hygieneRes.message }, true),
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: toolText({ passive: true, ...hygieneRes.audit }),
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unknown tool: ${toolName}` },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}
