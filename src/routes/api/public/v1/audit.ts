import { createFileRoute } from "@tanstack/react-router";
import { runStackAudit } from "@/lib/stack-audit.server";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

function strictBool(value: unknown): boolean {
  return value === true || value === "true" || value === "1";
}

export const Route = createFileRoute("/api/public/v1/audit")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          const domains = url.searchParams.get("domains") ?? "";
          const res = await runStackAudit(
            domains,
            {
              maxScore: url.searchParams.get("maxScore"),
              blockBreached: url.searchParams.get("blockBreached"),
              blockActiveCritical: url.searchParams.get("blockActiveCritical"),
              blockCriticalSubprocessor: url.searchParams.get("blockCriticalSubprocessor"),
              allowIncomplete: url.searchParams.get("allowIncomplete"),
              failOnUnscored: url.searchParams.get("failOnUnscored"),
            },
            url.origin,
          );
          if (!res.ok) {
            return Response.json(
              { ...res, overallPass: false },
              {
                status: res.code === "service_unavailable" ? 503 : 400,
                headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" },
              },
            );
          }
          const strictStatus = strictBool(url.searchParams.get("strictStatus"));
          return Response.json(
            { ok: true, cached: true, ...res.audit },
            {
              status: strictStatus && !res.audit.overallPass ? 422 : 200,
              headers: {
                ...PUBLIC_CORS_HEADERS,
                "Cache-Control": "no-store",
              },
            },
          );
        } catch {
          return Response.json(
            {
              ok: false,
              code: "service_unavailable",
              message: "Stack audit is temporarily unavailable. Please retry shortly.",
            },
            { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        }
      },
      POST: async ({ request }) => {
        try {
          const url = new URL(request.url);
          let body: unknown;
          try {
            body = await request.json();
          } catch {
            return Response.json(
              { ok: false, code: "invalid_json", message: "Request body must be valid JSON." },
              { status: 400, headers: PUBLIC_CORS_HEADERS },
            );
          }
          if (!body || typeof body !== "object" || Array.isArray(body)) {
            return Response.json(
              { ok: false, code: "invalid_body", message: "Request body must be a JSON object." },
              { status: 400, headers: PUBLIC_CORS_HEADERS },
            );
          }
          const obj = body as Record<string, unknown>;
          const rawDomains = Array.isArray(obj["domains"])
            ? obj["domains"].map((d) => String(d ?? ""))
            : typeof obj["domains"] === "string"
              ? obj["domains"]
              : "";

          const res = await runStackAudit(
            rawDomains,
            {
              maxScore:
                typeof obj["maxScore"] === "number" || typeof obj["maxScore"] === "string"
                  ? obj["maxScore"]
                  : undefined,
              blockBreached:
                typeof obj["blockBreached"] === "boolean" ||
                typeof obj["blockBreached"] === "string"
                  ? obj["blockBreached"]
                  : undefined,
              blockActiveCritical:
                typeof obj["blockActiveCritical"] === "boolean" ||
                typeof obj["blockActiveCritical"] === "string"
                  ? obj["blockActiveCritical"]
                  : undefined,
              blockCriticalSubprocessor:
                typeof obj["blockCriticalSubprocessor"] === "boolean" ||
                typeof obj["blockCriticalSubprocessor"] === "string"
                  ? obj["blockCriticalSubprocessor"]
                  : undefined,
              allowIncomplete:
                typeof obj["allowIncomplete"] === "boolean" ||
                typeof obj["allowIncomplete"] === "string"
                  ? obj["allowIncomplete"]
                  : undefined,
              failOnUnscored:
                typeof obj["failOnUnscored"] === "boolean" ||
                typeof obj["failOnUnscored"] === "string"
                  ? obj["failOnUnscored"]
                  : undefined,
            },
            url.origin,
          );
          if (!res.ok) {
            return Response.json(
              { ...res, overallPass: false },
              {
                status: res.code === "service_unavailable" ? 503 : 400,
                headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" },
              },
            );
          }
          const strictStatus = strictBool(obj["strictStatus"]);
          return Response.json(
            { ok: true, cached: true, ...res.audit },
            {
              status: strictStatus && !res.audit.overallPass ? 422 : 200,
              headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" },
            },
          );
        } catch {
          return Response.json(
            {
              ok: false,
              code: "service_unavailable",
              message: "Stack audit is temporarily unavailable. Please retry shortly.",
            },
            { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
