import { createFileRoute } from "@tanstack/react-router";
import { readSupplyChainOverview, readVendorBlastRadius } from "@/lib/supply-chain.server";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

export const Route = createFileRoute("/api/public/v1/blast-radius")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request }) => {
        try {
          const url = new URL(request.url);
          const vendor = url.searchParams.get("vendor")?.trim() ?? "";
          const rawHops = Number(url.searchParams.get("hops") ?? "4");
          const maxHops = Number.isFinite(rawHops)
            ? Math.max(1, Math.min(6, Math.round(rawHops)))
            : 4;

          if (!vendor) {
            const data = await readSupplyChainOverview();
            return Response.json(
              { ok: true, ...data },
              {
                status: 200,
                headers: {
                  ...PUBLIC_CORS_HEADERS,
                  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
                },
              },
            );
          }

          const radius = await readVendorBlastRadius(vendor, maxHops);
          if (!radius) {
            return Response.json(
              {
                ok: false,
                code: "not_found",
                vendor,
                message: `No mapped supply-chain dependencies found for '${vendor}'.`,
              },
              { status: 404, headers: PUBLIC_CORS_HEADERS },
            );
          }

          return Response.json(
            { ok: true, blastRadius: radius },
            {
              status: 200,
              headers: {
                ...PUBLIC_CORS_HEADERS,
                "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
              },
            },
          );
        } catch {
          return Response.json(
            {
              ok: false,
              code: "service_unavailable",
              message: "Supply-chain graph is temporarily unavailable.",
            },
            { status: 503, headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
