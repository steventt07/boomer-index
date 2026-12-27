import { INDUSTRY_CATEGORIES, UNCATEGORIZED_LABEL } from "./industry";

export const ANALYSIS_COHORTS = ["AI Labs", "Fortune 500", "YC"] as const;
export const ANALYSIS_REVIEWS = ["all", "clear", "pending", "unknown"] as const;
export const ANALYSIS_SORTS = ["rank", "aiCredit", "domain"] as const;
export const ANALYSIS_INDUSTRIES = ["all", ...INDUSTRY_CATEGORIES, UNCATEGORIZED_LABEL] as const;
export const MAX_ANALYSIS_DOMAINS = 25;
export const MAX_MCP_ROWS = 25;
export const MAX_JSON_ROWS = 100;
export const MAX_CSV_ROWS = 10000;
export const MAX_OFFSET = 1000000;
