import { readFileSync } from "node:fs";
import { it, expect, describe } from "vitest";
import {
  BASELINE_METHOD_VERSION,
  CURRENT_METHOD_ANNOTATION,
  CURRENT_METHOD_SHORT,
  CURRENT_METHOD_VERSION,
  SHADOW_METHOD_VERSION,
  TRIAL_INPUT_REVISION,
} from "@/lib/history";
import { PUBLIC_MCP_TOOLS } from "@/lib/mcp-registry";
import { MAX_STACK_DOMAINS } from "@/lib/manifest.mjs";
import { AUTO_SCORE_MAX, autoScoreConfig } from "@/lib/score-budget";
import { WEIGHTS } from "@/lib/scoring";
import { METHODOLOGY_ROWS } from "@/lib/methodology";
import { isMonitorsDisabled } from "@/lib/monitors.server";
import { isMonetizationEnabled } from "@/lib/deep-scan";
import { getDeepScanCapabilities } from "@/lib/deep-scan.server";
import { ADDRESS_DAYS } from "@/lib/visitor-data";

const read = (file: string) => readFileSync(file, "utf8");
const reference = read("public/llms.txt");
const openapi = JSON.parse(read("public/openapi.json"));
const variables = Object.fromEntries(
  read(".env.example")
    .split(/\r?\n/)
    .filter((line) => /^[A-Z0-9_]+=/.test(line))
    .map((line) => line.split("=")),
);

describe("release documentation follows the shipped product", () => {
  it("pins the public and historical versions and every metric weight", () => {
    const trial = read("SCORING-TRIAL.md");
    const method = read(`docs/scoring-${CURRENT_METHOD_SHORT}.md`);
    for (const target of [reference, openapi.info.description, read("README.md"), trial, method])
      expect(target).toContain(CURRENT_METHOD_VERSION);
    for (const target of [
      method,
      CURRENT_METHOD_ANNOTATION.description,
      openapi.info.description,
    ]) {
      expect(target).toContain(`${WEIGHTS.aiNative}%`);
      expect(target).toContain(`${100 - WEIGHTS.aiNative}%`);
    }
    for (const revision of [BASELINE_METHOD_VERSION, SHADOW_METHOD_VERSION, TRIAL_INPUT_REVISION])
      expect(trial).toContain(revision);
    const live = Object.values(WEIGHTS)
      .map((n) => Number(n.toFixed(2)) + "%")
      .sort();
    expect(METHODOLOGY_ROWS.map((p) => p.weight).sort()).toEqual(live);
    const documented = [...reference.matchAll(/^- \*\*[^*]+? \(([\d.]+%)\)\*\*/gm)].map(
      (m) => m[1],
    );
    expect(documented.sort()).toEqual(live);
  });
  it("documents each tool once with the same parameters and access as discovery", () => {
    const tools = [...reference.matchAll(/^\s+- `(\w+)\(\{ ([^}]+) \}\)`/gm)];
    expect(tools.map((m) => m[1])).toEqual(PUBLIC_MCP_TOOLS.map((t) => t.name));
    const writeOffset = reference.indexOf("One write tool");
    expect(writeOffset).toBeGreaterThan(0);
    PUBLIC_MCP_TOOLS.forEach((tool, index) => {
      const match = tools[index]!;
      expect(match.index! < writeOffset).toBe(tool.annotations.readOnlyHint);
      const args = match[2]!.split(", ");
      expect(args.map((n) => n.replace("?", "")).sort()).toEqual(
        Object.keys(tool.inputSchema.properties).sort(),
      );
      expect(args.filter((n) => !n.endsWith("?"))).toEqual(
        "required" in tool.inputSchema ? tool.inputSchema.required : [],
      );
    });
    expect(openapi.paths["/api/public/mcp"].post.description).toContain("post_roast");
  });
  it("describes blocked checks and the whole vendor list", () => {
    for (const method of ["get", "post"]) {
      const op = openapi.paths["/api/public/v1/audit"][method];
      expect(op.responses["503"].headers["Cache-Control"].schema.const).toBe("no-store");
      expect(op.responses["422"]).toBeDefined();
    }
    const verify = openapi.paths["/api/public/v1/verify"].get;
    for (const status of [404, 422, 503]) expect(verify.responses[status]).toBeDefined();
    expect(openapi.components.schemas.StackRequest.properties.domains.oneOf[0].maxItems).toBe(
      MAX_STACK_DOMAINS,
    );
    expect(read("action.yml")).toContain("up to " + MAX_STACK_DOMAINS);
    expect(openapi.components.schemas.ScoreBasis.enum).toEqual([
      "percentile",
      "singleton",
      "legacy",
      "incomplete",
      "unavailable",
    ]);
  });
  it("keeps the sample budget, address retention, monitor and preview switches honest", () => {
    expect(variables["AUTO_SCORE_DAILY_CAP"]).toBe(String(AUTO_SCORE_MAX));
    expect(autoScoreConfig(undefined).cap).toBe(AUTO_SCORE_MAX);
    expect(read("README.md")).toContain(AUTO_SCORE_MAX.toLocaleString("en-US") + " job slots");
    expect(read("docs/RELEASE-CHECKS.md")).toContain(ADDRESS_DAYS + " days");
    expect(isMonitorsDisabled(variables)).toBe(true);
    expect(isMonitorsDisabled({ ...variables, CONTEXT_MONITORS_ENABLED: "1" })).toBe(false);
    expect(
      isMonitorsDisabled({ CONTEXT_MONITORS_ENABLED: "true", CONTEXT_MONITORS_DISABLED: "1" }),
    ).toBe(true);
    expect(isMonetizationEnabled(variables["VITE_ENABLE_MONETIZATION"])).toBe(false);
    expect(isMonetizationEnabled("true")).toBe(true);
    expect(getDeepScanCapabilities().billingSchemaReady).toBe(false);
  });
});
