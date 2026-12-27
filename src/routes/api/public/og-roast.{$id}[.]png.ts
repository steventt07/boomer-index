import { createFileRoute } from "@tanstack/react-router";
import { serverCardLogos } from "@/lib/card-logos.server";
import { renderSvgToPng } from "@/lib/og-png.server";
import { buildGenericRoastCardSvg, buildRoastCardSvg } from "@/lib/roast-card";
import { PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Short, so a roast that gets taken down does not live on in caches for long.
const CACHE = "public, max-age=300, s-maxage=600";

async function ogRoast(request: Request, rawId: string, method: "GET" | "HEAD"): Promise<Response> {
  let svg = buildGenericRoastCardSvg();
  let cache = CACHE;
  try {
    if (UUID.test(rawId)) {
      const { readRoast } = await import("@/lib/roasts.server");
      const data = await readRoast(rawId);
      if (data.enabled && data.roast) {
        const logos = await serverCardLogos(request, [data.roast.company.domain]);
        svg = buildRoastCardSvg(data.roast, logos);
      }
    }
  } catch {
    cache = "no-store";
  }

  try {
    const png = await renderSvgToPng(svg);
    return new Response(method === "HEAD" ? null : new Uint8Array(png), {
      headers: {
        ...PUBLIC_CORS_HEADERS,
        "Content-Type": "image/png",
        "Content-Length": String(png.byteLength),
        "Cache-Control": cache,
      },
    });
  } catch (error) {
    console.error("Failed to render roast OG PNG", error);
    return new Response("OG image rendering failed", {
      status: 503,
      headers: { ...PUBLIC_CORS_HEADERS, "Cache-Control": "no-store" },
    });
  }
}

export const Route = createFileRoute("/api/public/og-roast/{$id}.png")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request, params }) => ogRoast(request, params.id, "GET"),
      HEAD: async ({ request, params }) => ogRoast(request, params.id, "HEAD"),
    },
  },
});
