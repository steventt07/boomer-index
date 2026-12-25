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
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/mcp")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        const origin = new URL(request.url).origin;
        return Response.json(
          {
            name: "boomer-index-mcp",
            protocol: "mcp-jsonrpc-2.0",
            protocolVersion: MCP_PROTOCOL_VERSION,
            endpoint: `${origin}/api/public/mcp`,
            // post_roast writes. Each roast tool says in its annotations whether it does.
            readOnly: PUBLIC_MCP_TOOLS.every((tool) => tool.annotations.readOnlyHint),
            tools: PUBLIC_MCP_TOOLS,
          },
          {
            status: 200,
            headers: {
              ...PUBLIC_CORS_HEADERS,
              "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
            },
          },
        );
      },
      POST: async ({ request }) => {
        const origin = new URL(request.url).origin;
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: "Parse error: invalid JSON payload." },
            },
            { status: 400, headers: PUBLIC_CORS_HEADERS },
          );
        }

        try {
          const response = await handleMcpJsonRpc(
            body,
            {
              readCachedLookup: (domain) => getCachedCompanyLookup(domain, false),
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
            return new Response(null, { status: 202, headers: PUBLIC_CORS_HEADERS });
          }

          return Response.json(response, {
            status: unavailableTool(response) ? 503 : 200,
            headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" },
          });
        } catch {
          const id =
            body && typeof body === "object" && !Array.isArray(body) && "id" in body
              ? ((body as Record<string, unknown>)["id"] as string | number | null)
              : null;
          return Response.json(
            {
              jsonrpc: "2.0",
              id: typeof id === "string" || typeof id === "number" || id === null ? id : null,
              error: { code: -32603, message: "Internal server error while executing MCP tool." },
            },
            { status: 500, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
