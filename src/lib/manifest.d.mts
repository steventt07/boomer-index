export const MAX_STACK_DOMAINS: 25;
export function normalizePublicDomain(raw: string | null | undefined): string | null;
export type VendorMatch = {
  domain: string;
  sourceKind: "package.json" | "python" | "env_keys" | "domain";
  matchedToken: string;
};
export function manifestMatches(content: string, filenameHint?: string): VendorMatch[];
