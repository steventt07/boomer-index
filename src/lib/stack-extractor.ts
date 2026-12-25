import { MAX_STACK_DOMAINS, manifestMatches, type VendorMatch } from "./manifest.mjs";

export type { VendorMatch };
export type ExtractStackResult = { domains: string[]; matches: VendorMatch[]; omitted: number };

export function extractVendorsFromManifest(content: string, filenameHint = ""): ExtractStackResult {
  const all = manifestMatches(content, filenameHint);
  const matches = all.slice(0, MAX_STACK_DOMAINS);
  return {
    matches,
    domains: matches.map((match) => match.domain),
    omitted: all.length - matches.length,
  };
}
