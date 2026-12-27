import { MCP_PROTOCOL_VERSION, SUPPORTED_MCP_VERSIONS } from "./mcp-server";
import { PUBLIC_CORS_HEADERS } from "./trust-policy";

export const MCP_HEADERS = {
  ...PUBLIC_CORS_HEADERS,
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, MCP-Protocol-Version, MCP-Session-Id, Mcp-Method, Mcp-Name",
  "Cache-Control": "no-store",
};

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function transportError(
  status: number,
  code: number,
  message: string,
  body?: unknown,
  data?: unknown,
) {
  const id = record(body)["id"];
  return Response.json(
    {
      jsonrpc: "2.0",
      id: typeof id === "string" || typeof id === "number" ? id : null,
      error: { code, message, ...(data ? { data } : {}) },
    },
    { status, headers: MCP_HEADERS },
  );
}

export function checkMcpRequest(request: Request) {
  // The service is public and cross-origin. Accept serialized web origins only.
  const origin = request.headers.get("origin");
  if (origin !== null) {
    let valid = false;
    try {
      const url = new URL(origin);
      valid = ["https:", "http:"].includes(url.protocol) && origin === url.origin;
    } catch {
      /* A malformed origin is never accepted. */
    }
    if (!valid) return transportError(403, -32600, "Invalid Origin.");
  }
  const modes = new URL(request.url).searchParams.getAll("mode");
  if (modes.length > 1 || (modes.length === 1 && modes[0] !== "analysis"))
    return transportError(400, -32602, "Unknown MCP mode.");
  return null;
}

// Bound the actual bytes even when Content-Length is missing.
export async function mcpBody(request: Request): Promise<{ body: unknown } | Response> {
  const maxBytes = 64 * 1024;
  const oversized = () => transportError(413, -32600, "MCP requests may contain up to 64 KiB.");
  if (Number(request.headers.get("content-length")) > maxBytes) return oversized();
  const reader = request.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0,
    text = "";
  try {
    if (reader)
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          void reader.cancel().catch(() => {});
          return oversized();
        }
        text += decoder.decode(value, { stream: true });
      }
    return { body: JSON.parse(text + decoder.decode()) };
  } catch {
    return transportError(400, -32700, "Parse error. Invalid JSON payload.");
  } finally {
    reader?.releaseLock();
  }
}

/** Modern requests mirror body metadata in the HTTP headers. Earlier clients
 * establish a protocol version via initialize and may omit the headers. */
export function checkMcpProtocol(headers: Headers, body: unknown) {
  const request = record(body),
    params = record(request["params"]),
    meta = record(params["_meta"]);
  const version = headers.get("MCP-Protocol-Version");
  const method = headers.get("Mcp-Method"),
    name = headers.get("Mcp-Name");
  const declared = meta["io.modelcontextprotocol/protocolVersion"];
  const capabilities = meta["io.modelcontextprotocol/clientCapabilities"];
  const modern = version === MCP_PROTOCOL_VERSION || declared !== undefined;
  if (version !== null && !SUPPORTED_MCP_VERSIONS.includes(version))
    return transportError(400, -32022, "Unsupported protocol version", body, {
      supported: SUPPORTED_MCP_VERSIONS,
      requested: version,
    });
  if (
    modern &&
    (typeof declared !== "string" ||
      !capabilities ||
      typeof capabilities !== "object" ||
      Array.isArray(capabilities))
  )
    return transportError(
      400,
      -32602,
      "Missing MCP protocol version or client capabilities.",
      body,
    );
  if (
    (modern && version !== declared) ||
    ((modern || method !== null) && method !== request["method"]) ||
    (request["method"] === "tools/call" && (modern || name !== null) && name !== params["name"])
  ) {
    return transportError(400, -32020, "Missing or inconsistent MCP request headers.", body);
  }
  if (modern && request["method"] === "initialize")
    return transportError(404, -32601, "Use server/discover for stateless requests.", body);
  return null;
}
