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
    expect(displayCompanyName("IBM CORP INC")).toBe("IBM Corp INC");
  });

  it("leaves mixed-case names untouched", () => {
    expect(displayCompanyName("NRG Energy")).toBe("NRG Energy");
  });
});

describe("isWordmarkAspect", () => {
  it("flags wide wordmarks but not square icons", () => {
    expect(isWordmarkAspect(400, 80)).toBe(true);
    expect(isWordmarkAspect(128, 128)).toBe(false);
    expect(isWordmarkAspect(0, 0)).toBe(false);
  });
});
