// Browser-safe normalization of context.dev's first EIC industry entry.
export const INDUSTRY_CATEGORIES = [
  "Tech/Software", "Finance", "Telecom", "Healthcare", "Retail",
  "Industrial", "Energy", "Media", "Government/Education", "Other",
] as const;

export type IndustryCategory = (typeof INDUSTRY_CATEGORIES)[number];
export const UNCATEGORIZED_LABEL = "Uncategorized";

export function industryStorage(eic: unknown) {
  return {
    industry: normalizeIndustry(eic),
    industry_raw: Array.isArray(eic) ? JSON.stringify(eic) : null,
    industry_checked_at: new Date().toISOString(),
  };
}

export function normalizeIndustry(eic: unknown): IndustryCategory | null {
  if (!Array.isArray(eic) || eic.length === 0) return null;
  const first: unknown = eic[0];
  if (!first || typeof first !== "object" || !("industry" in first)) return null;
  if (typeof first.industry !== "string" || !first.industry.trim()) return null;
  switch (first.industry.trim()) {
    case "Technology": return "Tech/Software";
    case "Finance": return "Finance";
    case "Telecommunications": return "Telecom";
    case "Healthcare": return "Healthcare";
    case "Retail & E-commerce":
    case "Consumer Packaged Goods (CPG)":
    case "Luxury & Fashion": return "Retail";
    case "Industrial & Energy":
      return "subindustry" in first && typeof first.subindustry === "string" && /energy|oil|gas|power|utilit|solar|wind|nuclear|renewable|fuel/i.test(first.subindustry)
        ? "Energy" : "Industrial";
    case "Aerospace & Defense":
    case "Chemicals & Materials":
    case "Automotive & Transportation":
    case "Logistics & Supply Chain":
    case "Construction & Built Environment":
    case "Agriculture & Food": return "Industrial";
    case "Entertainment":
    case "News & Media":
    case "Sports": return "Media";
    case "Education":
    case "Government & Nonprofit": return "Government/Education";
    default: return "Other";
  }
}