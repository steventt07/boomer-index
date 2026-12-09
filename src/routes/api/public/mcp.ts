import { createFileRoute } from "@tanstack/react-router";
import { readVulnerabilityFeed } from "@/lib/feeds.server";
import { runLiveHygieneAudit } from "@/lib/hygiene.server";
import { readCachedLookup } from "@/lib/leaderboard.server";
import { handleMcpJsonRpc, MCP_PROTOCOL_VERSION, MCP_TOOLS } from "@/lib/mcp-server";
import { runStackAudit } from "@/lib/stack-audit.server";
import { readSubprocessors } from "@/lib/subprocessors.server";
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
            readOnly: true,
            tools: MCP_TOOLS,
          },
          {
            status: 200,
            headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "public, max-age=300" },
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

        const response = await handleMcpJsonRpc(
          body,
          {
            readCachedLookup,
            readSubprocessors,
            readVendorBlastRadius,
            readVulnerabilityFeed,
            runStackAudit,
            runLiveHygieneAudit,
          },
          origin,
        );

        if (!response) {
          return new Response(null, { status: 202, headers: PUBLIC_CORS_HEADERS });
        }

        return Response.json(response, {
          status: 200,
          headers: PUBLIC_CORS_HEADERS,
        });
      },
    },
  },
});
