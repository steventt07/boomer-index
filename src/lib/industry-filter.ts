import { z } from "zod";
import { INDUSTRY_CATEGORIES, UNCATEGORIZED_LABEL } from "./industry";
import { ALL_INDUSTRIES } from "./industry-stats";
export const industryFilterSchema = z
  .object({
    industry: z
      .enum([ALL_INDUSTRIES, ...INDUSTRY_CATEGORIES, UNCATEGORIZED_LABEL])
      .default(ALL_INDUSTRIES),
  })
  .default({ industry: ALL_INDUSTRIES });
