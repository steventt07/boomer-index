import { describe, expect, it } from "vitest";
import { isWordmarkAspect } from "@/lib/logos";
import { displayCompanyName } from "@/lib/company-display";

describe("displayCompanyName", () => {
  it("title-cases multi-word all-caps SEC names", () => {
    expect(displayCompanyName("INTERNATIONAL BUSINESS MACHINES")).toBe(
      "International Business Machines",
    );
  });

  it("keeps short acronyms and single-word names intact", () => {
    expect(displayCompanyName("AGCO")).toBe("AGCO");
    expect(displayCompanyName("IBM CORP INC")).toBe("IBM Corp Inc");
  });

  it("drops EDGAR state-of-incorporation suffixes", () => {
    expect(displayCompanyName("AGCO CORP /DE")).toBe("AGCO Corp");
    expect(displayCompanyName("INTERNATIONAL BANCSHARES CORP /TX/")).toBe(
      "International Bancshares Corp",
    );
  });

  it("leaves mixed-case names untouched", () => {
    expect(displayCompanyName("NRG Energy")).toBe("NRG Energy");
  });
});

describe("isWordmarkAspect", () => {
  it("flags illegibly wide wordmarks but keeps square icons and moderate wordmarks", () => {
    expect(isWordmarkAspect(170, 24)).toBe(true); // anthropic.com wordmark
    expect(isWordmarkAspect(60, 25)).toBe(false); // stripe.com wordmark
    expect(isWordmarkAspect(272, 92)).toBe(false); // google.com wordmark
    expect(isWordmarkAspect(128, 128)).toBe(false);
    expect(isWordmarkAspect(0, 0)).toBe(false);
  });
});
