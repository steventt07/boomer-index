import { describe, expect, it } from "vitest";
import { INDUSTRY_CATEGORIES, normalizeIndustry } from "@/lib/industry";

describe("normalizeIndustry", () => {
  it.each([
    ["Technology", "Tech/Software"],
    ["Finance", "Finance"],
    ["Telecommunications", "Telecom"],
    ["Healthcare", "Healthcare"],
    ["Retail & E-commerce", "Retail"],
    ["Consumer Packaged Goods (CPG)", "Retail"],
    ["Luxury & Fashion", "Retail"],
    ["Industrial & Energy", "Industrial"],
    ["Aerospace & Defense", "Industrial"],
    ["Chemicals & Materials", "Industrial"],
    ["Automotive & Transportation", "Industrial"],
    ["Logistics & Supply Chain", "Industrial"],
    ["Construction & Built Environment", "Industrial"],
    ["Agriculture & Food", "Industrial"],
    ["Entertainment", "Media"],
    ["News & Media", "Media"],
    ["Sports", "Media"],
    ["Education", "Government/Education"],
    ["Government & Nonprofit", "Government/Education"],
    ["Lifestyle & Leisure", "Other"],
    ["Hospitality & Tourism", "Other"],
    ["Real Estate & PropTech", "Other"],
    ["Legal & Compliance", "Other"],
    ["Professional Services & Agencies", "Other"],
    ["Unknown non-empty industry", "Other"],
  ])("maps %s to %s", (industry, category) => {
    expect(normalizeIndustry([{ industry }])).toBe(category);
  });

  it.each(["Energy", "Oil", "Gas", "Power", "Utilities", "Solar", "Wind", "Nuclear", "Renewables", "Fuel"])(
    "maps Industrial & Energy / %s to Energy", (subindustry) => {
      expect(normalizeIndustry([{ industry: "Industrial & Energy", subindustry }])).toBe("Energy");
    },
  );

  it.each(["Manufacturing", "", null, undefined])("keeps non-energy subindustry %s Industrial", (subindustry) => {
    expect(normalizeIndustry([{ industry: "Industrial & Energy", subindustry }])).toBe("Industrial");
  });

  it.each([undefined, null, [], [{}], [null], [{ industry: null }], [{ industry: "" }], [{ industry: "   " }]])(
    "returns null for missing or empty input %j", (eic) => {
      expect(normalizeIndustry(eic)).toBeNull();
    },
  );

  it("uses only the first EIC entry", () => {
    expect(normalizeIndustry([{ industry: "Finance" }, { industry: "Technology" }])).toBe("Finance");
    expect(normalizeIndustry([{ industry: "" }, { industry: "Technology" }])).toBeNull();
  });

  it("exports the complete normalized category list", () => {
    expect(INDUSTRY_CATEGORIES).toEqual([
      "Tech/Software", "Finance", "Telecom", "Healthcare", "Retail", "Industrial", "Energy", "Media", "Government/Education", "Other",
    ]);
  });
});