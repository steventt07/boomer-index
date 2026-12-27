import { publicScore } from "@/lib/public-score";
import { observeHold } from "@/lib/gate-observations.server";
import { ANALYSIS_MCP_TOOLS, MCP_TOOLS, PUBLIC_MCP_TOOLS } from "./mcp-registry";
export { MCP_TOOLS, PUBLIC_MCP_TOOLS, ROAST_MCP_TOOLS } from "./mcp-registry";
import type { PublicFeedData } from "./feeds";
import type { LiveHygieneAuditResponse } from "./hygiene.server";
import { ALL_INDUSTRIES, type IndustryFilter } from "./industry-stats";
import type { LookupResponse } from "./boomer.server";
import type { Answer } from "./roast-agents.server";
import type { PublicSubprocessors } from "./subprocessors.server";
import type { StackAuditPolicyInput } from "./stack-audit.server";
import type { StackAuditResult } from "./stack-audit";
import type { SupplyChainBlastRadius } from "./supply-chain";
import { evaluateTrustPolicy, normalizePublicDomain, parseTrustPolicyParams } from "./trust-policy";

export const MCP_PROTOCOL_VERSION = "2026-07-28";
export const LEGACY_MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const SUPPORTED_MCP_VERSIONS = [MCP_PROTOCOL_VERSION, ...LEGACY_MCP_VERSIONS];
const serverInfo = { name: "boomer-index-mcp", version: "1.1.0" };

export type McpServerDependencies = {
  analysisOnly?: boolean;
  analyzeCompanies: typeof import("./public-analysis.server").analyzeCompanies;
  getCompanyHistory: typeof import("./public-analysis.server").getCompanyHistory;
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
  /** The roast tools are offered only when this is here. `post` already knows the caller's key. */
  roasts?: {
    list: (query: unknown) => Promise<Answer>;
    read: (id: unknown) => Promise<Answer>;
    crowd: (domain: unknown) => Promise<Answer>;
    post: (roast: unknown) => Promise<Answer>;
  };
};

type JsonRpcId = string | number | null;

export type McpJsonRpcResponse = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

function toolText(payload: unknown, isError = false, structured = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(structured ? { structuredContent: payload } : {}),
    ...(isError ? { isError: true } : {}),
    ...(isError && asRecord(payload)["code"] === "service_unavailable"
      ? { _meta: { "boomerindex.com/unavailable": true } }
      : {}),
  };
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function unavailableTool(response: McpJsonRpcResponse) {
  return asRecord(asRecord(response.result)["_meta"])["boomerindex.com/unavailable"] === true;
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

  if (!hasId || id === null || (typeof id === "number" && !Number.isSafeInteger(id))) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Requests require a string or integer id." },
    };
  }

  if (method === "server/discover") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        resultType: "complete",
        supportedVersions: SUPPORTED_MCP_VERSIONS,
        capabilities: { tools: {} },
        _meta: { "io.modelcontextprotocol/serverInfo": serverInfo },
      },
    };
  }

  if (method === "initialize") {
    const requested = asRecord(req["params"])["protocolVersion"];
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion:
          typeof requested === "string" && LEGACY_MCP_VERSIONS.includes(requested)
            ? requested
            : LEGACY_MCP_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo,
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
      result: {
        tools: deps.analysisOnly ? ANALYSIS_MCP_TOOLS : deps.roasts ? PUBLIC_MCP_TOOLS : MCP_TOOLS,
      },
    };
  }

  if (method === "tools/call") {
    const params = asRecord(req["params"]);
    const toolName = typeof params["name"] === "string" ? params["name"] : "";
    const args = asRecord(params["arguments"]);

    if (deps.analysisOnly && !ANALYSIS_MCP_TOOLS.some((tool) => tool.name === toolName)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Tool unavailable in read-only analysis mode." },
      };
    }
    if (params["arguments"] !== undefined && args !== params["arguments"]) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Tool arguments must be an object." },
      };
    }
    if (toolName === "analyze_companies" || toolName === "get_company_history") {
      const data =
        toolName === "analyze_companies"
          ? await deps.analyzeCompanies(args)
          : await deps.getCompanyHistory(args);
      return { jsonrpc: "2.0", id, result: toolText(data, !data.ok, true) };
    }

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
      const lookup = await deps.readCachedLookup(domain).catch(() => ({
        ok: false as const,
        code: "service_unavailable",
        message: "Saved reports are temporarily unavailable.",
      }));
      if (!lookup.ok) {
        if (lookup.code !== "not_found") observeHold();
        return {
          jsonrpc: "2.0",
          id,
          result: toolText(
            {
              error: lookup.message,
              code: lookup.code === "not_found" ? "not_found" : "service_unavailable",
              domain,
              ...(lookup.code === "not_found"
                ? { searchUrl: origin + "/?find=" + encodeURIComponent(domain) }
                : {}),
            },
            true,
          ),
        };
      }
      const subprocessors = await deps
        .readSubprocessors(lookup.result.company.domain)
        .catch(() => null);
      return {
        jsonrpc: "2.0",
        id,
        result: toolText(
          publicScore(domain, lookup.result, subprocessors),
          false,
          deps.analysisOnly,
        ),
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
      const lookup = await deps.readCachedLookup(domain).catch(() => ({
        ok: false as const,
        code: "service_unavailable",
        message: "Saved reports are temporarily unavailable.",
      }));
      if (!lookup.ok) {
        if (lookup.code !== "not_found") observeHold();
        return {
          jsonrpc: "2.0",
          id,
          result: toolText(
            {
              error: lookup.message,
              code: lookup.code === "not_found" ? "not_found" : "service_unavailable",
              domain,
              pass: false,
            },
            true,
          ),
        };
      }
      const subprocessors = await deps
        .readSubprocessors(lookup.result.company.domain)
        .catch(() => null);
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
      observeHold(evaluation);
      return {
        jsonrpc: "2.0",
        id,
        result: evaluation.unavailable
          ? toolText({ ...evaluation, code: "service_unavailable" }, true)
          : toolText(evaluation),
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
      const auditRes = await deps
        .runStackAudit(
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
        )
        .catch(() => ({
          ok: false as const,
          code: "service_unavailable",
          message: "Stack verification is temporarily unavailable.",
        }));
      if (!auditRes.ok) {
        return {
          jsonrpc: "2.0",
          id,
          result: toolText(
            { error: auditRes.message, code: auditRes.code, overallPass: false },
            true,
          ),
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

    if (deps.roasts) {
      const { list, read, crowd, post } = deps.roasts;
      const call = {
        list_roasts: () => list(args),
        read_roast: () => read(args["id"]),
        get_crowd_call: () => crowd(args["domain"]),
        post_roast: () => post(args),
      };
      if (Object.hasOwn(call, toolName)) {
        const { status, body } = await call[toolName as keyof typeof call]();
        return { jsonrpc: "2.0", id, result: toolText(body, status >= 400) };
      }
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
