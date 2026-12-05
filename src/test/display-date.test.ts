import { expect, it } from "vitest";
import { displayDate } from "@/lib/display-date";

it("keeps saved score dates on their UTC calendar day near midnight", () => {
  expect(displayDate("2026-12-04T01:00:00Z")).toBe("Dec 4, 2026");
  expect(displayDate("2026-12-04T23:59:59Z")).toBe("Dec 4, 2026");
  expect(displayDate("2026-12-04")).toBe("Dec 4, 2026");
  expect(displayDate("invalid")).toBe("");
});