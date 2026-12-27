import { readCardLogos, type CardLogos } from "./card-logos";
import { SITE_URL } from "./site";

type StaticAssets = { fetch: (request: Request) => Promise<Response> };

/** Nitro attaches the worker bindings to this request. Never fetch from a user-supplied host. */
export async function serverCardLogos(
  request: Request,
  domains: readonly string[],
): Promise<CardLogos> {
  const runtime = (
    request as Request & {
      runtime?: { cloudflare?: { env?: { ASSETS?: StaticAssets } } };
    }
  )?.runtime;
  const assets = runtime?.cloudflare?.env?.ASSETS;
  if (!assets) return new Map();
  return readCardLogos(domains, (path) => assets.fetch(new Request(new URL(path, SITE_URL))));
}
