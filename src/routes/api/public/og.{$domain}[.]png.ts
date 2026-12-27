import { createFileRoute } from "@tanstack/react-router";
import { serverCardLogos } from "@/lib/card-logos.server";
import { getCachedCompanyLookup } from "@/lib/cached-reads.server";
import { ogImageCacheKey } from "@/lib/company-seo";
import { LEVEL_ART } from "@/lib/level-art-data";
import { renderSvgToPng } from "@/lib/og-png.server";
import { buildScoreCardSvg, buildUnscoredCardSvg } from "@/lib/share-card";
import { normalizePublicDomain, PUBLIC_CORS_HEADERS } from "@/lib/trust-policy";

function computeEtag(cacheKey: string, length: number): string {
  let hash = 2166136261;
  for (let i = 0; i < cacheKey.length; i += 1) {
    hash ^= cacheKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `"og-${(hash >>> 0).toString(16)}-${length}"`;
}

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((part) => part.trim().replace(/^W\//, ""))
    .includes(etag);
}

async function handleOgPngRequest(
  request: Request,
  rawDomain: string,
  method: "GET" | "HEAD",
): Promise<Response> {
  const url = new URL(request.url);
  const domain = normalizePublicDomain(rawDomain);
  const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";

  let svg: string;
  let cacheKey: string;
  let status = 200;
  let cacheControl = "public, no-cache, must-revalidate";

  try {
    if (domain) {
      const lookup = await getCachedCompanyLookup(domain);
      const logos = await serverCardLogos(request, [
        lookup.ok ? lookup.result.company.domain : domain,
      ]);
      if (lookup.ok) {
        svg = buildScoreCardSvg(lookup.result, { theme, art: LEVEL_ART[theme], logos });
        cacheKey = `og:${domain}:${ogImageCacheKey(lookup.result)}:${theme}`;
      } else {
        svg = buildUnscoredCardSvg(domain, { theme, art: LEVEL_ART[theme], logos });
        cacheKey = `og:unscored:${domain}:${theme}`;
      }
    } else {
      svg = buildUnscoredCardSvg("", { theme, art: LEVEL_ART[theme] });
      cacheKey = `og:unscored:generic:${theme}`;
    }
  } catch {
    svg = buildUnscoredCardSvg(domain ?? "", { theme, art: LEVEL_ART[theme] });
    cacheKey = `og:fallback:${domain ?? "generic"}:${theme}`;
    cacheControl = "no-store";
    status = 503;
  }

  const etag = computeEtag(cacheKey, svg.length);
  if (cacheControl !== "no-store" && etagMatches(request.headers.get("if-none-match"), etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        ETag: etag,
        "Cache-Control": cacheControl,
      },
    });
  }

  try {
    const png = await renderSvgToPng(svg);
    const body = method === "HEAD" ? null : new Uint8Array(png);
    return new Response(body, {
      status,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        "Content-Type": "image/png",
        "Content-Length": String(png.byteLength),
        ETag: etag,
        "Cache-Control": cacheControl,
      },
    });
  } catch (error) {
    console.error("Failed to render OG PNG", error);
    return new Response("OG image rendering failed", {
      status: 503,
      headers: {
        ...PUBLIC_CORS_HEADERS,
        "Cache-Control": "no-store",
      },
    });
  }
}

export const Route = createFileRoute("/api/public/og/{$domain}.png")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS }),
      GET: async ({ request, params }) => handleOgPngRequest(request, params.domain, "GET"),
      HEAD: async ({ request, params }) => handleOgPngRequest(request, params.domain, "HEAD"),
    },
  },
});
