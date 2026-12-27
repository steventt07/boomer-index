import { publicReadHeaders } from "@/lib/public-read-cache.server";
import { createFileRoute } from "@tanstack/react-router";
import {
  getCachedCompanyLookup,
  getCachedSubprocessors,
  getCachedVulnerabilityFeed,
} from "@/lib/cached-reads.server";
import { runLiveHygieneAudit } from "@/lib/hygiene.server";
import {
  handleMcpJsonRpc,
  unavailableTool,
  MCP_PROTOCOL_VERSION,
  PUBLIC_MCP_TOOLS,
} from "@/lib/mcp-server";
import { crowdCall, listRoasts, showRoast, submitRoast } from "@/lib/roast-agents.server";
import { runStackAudit } from "@/lib/stack-audit.server";
import { readVendorBlastRadius } from "@/lib/supply-chain.server";
import { ANALYSIS_MCP_TOOLS } from "@/lib/mcp-registry";
import {
  checkMcpProtocol,
  checkMcpRequest,
  mcpBody,
  MCP_HEADERS,
  transportError,
} from "@/lib/mcp-transport";

export const Route = createFileRoute("/api/public/mcp")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async ({ request }) =>
        checkMcpRequest(request) ?? new Response(null, { status: 204, headers: MCP_HEADERS }),
      GET: async ({ request }) => {
        const error = checkMcpRequest(request);
        if (error) return error;
        const url = new URL(request.url);
        const origin = url.origin;
        const analysisOnly = url.searchParams.get("mode") === "analysis";
        if (request.headers.get("accept")?.includes("text/event-stream")) {
          return new Response(null, {
            status: 405,
            headers: { ...MCP_HEADERS, Allow: "POST, OPTIONS", Vary: "Accept, Origin" },
          });
        }
        const tools = analysisOnly ? ANALYSIS_MCP_TOOLS : PUBLIC_MCP_TOOLS;
        return Response.json(
          {
            name: "boomer-index-mcp",
            protocol: "mcp-jsonrpc-2.0",
            protocolVersion: MCP_PROTOCOL_VERSION,
            endpoint: origin + "/api/public/mcp" + (analysisOnly ? "?mode=analysis" : ""),
            // post_roast writes. Each roast tool says in its annotations whether it does.
            readOnly: tools.every((tool) => tool.annotations.readOnlyHint),
            tools,
          },
          {
            status: 200,
            headers: {
              ...MCP_HEADERS,
              "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
              Vary: "Accept, Origin",
            },
          },
        );
      },
      POST: async ({ request }) => {
        const error = checkMcpRequest(request);
        if (error) return error;
        const url = new URL(request.url);
        const origin = url.origin;
        const analysisOnly = url.searchParams.get("mode") === "analysis";
        const input = await mcpBody(request);
        if (input instanceof Response) return input;
        const { body } = input;
        const mismatch = checkMcpProtocol(request.headers, body);
        if (mismatch) return mismatch;
        try {
          const response = await handleMcpJsonRpc(
            body,
            {
              analysisOnly,
              analyzeCompanies: async (args) =>
                (await import("@/lib/public-analysis.server")).analyzeCompanies(args),
              getCompanyHistory: async (args) =>
                (await import("@/lib/public-analysis.server")).getCompanyHistory(args),
              readCachedLookup: (domain, confirmed) =>
                getCachedCompanyLookup(domain, false, confirmed),
              readSubprocessors: (domain) => getCachedSubprocessors(domain, false),
              readVendorBlastRadius,
              readVulnerabilityFeed: getCachedVulnerabilityFeed,
              runStackAudit,
              runLiveHygieneAudit,
              roasts: {
                list: (query) => listRoasts(query, request),
                read: (id) => showRoast(id, request),
                crowd: crowdCall,
                post: (roast) => submitRoast(request, async () => ({ value: roast })),
              },
            },
            origin,
          );

          if (!response) {
            return new Response(null, { status: 202, headers: MCP_HEADERS });
          }

          const modern = request.headers.get("MCP-Protocol-Version") === MCP_PROTOCOL_VERSION;
          if (modern && response.result && typeof response.result === "object") {
            response.result = { resultType: "complete", ...response.result };
          }
          return Response.json(response, {
            status: unavailableTool(response)
              ? 503
              : modern && response.error
                ? response.error.code === -32601
                  ? 404
                  : 400
                : 200,
            headers: {
              ...MCP_HEADERS,
              "Cache-Control": "no-store",
              ...(analysisOnly ? publicReadHeaders() : {}),
            },
          });
        } catch {
          return transportError(
            500,
            -32603,
            "Internal server error while executing MCP tool.",
            body,
          );
        }
      },
    },
  },
});
