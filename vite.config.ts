// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// A shared ranking must also match the code that interprets the saved data.
// A correction to a review list or cohort can change the public rows without
// a scoring change. Only the digest is embedded, never the source itself.
function analysisBuild() {
  const root = join(import.meta.dirname, "src/lib");
  const digest = createHash("sha256");
  for (const path of readdirSync(root, { recursive: true, encoding: "utf8" }).sort()) {
    if (/\.(?:ts|mjs|json)$/.test(path))
      digest
        .update(path)
        .update("\0")
        .update(readFileSync(join(root, path)))
        .update("\0");
  }
  return digest.digest("hex");
}

const RESVG_WASM_ID = "@resvg/resvg-wasm/index_bg.wasm?module";
const RESVG_WASM_DEV_VIRTUAL = "\0resvg-wasm-dev";

function resvgWasmPlugins(): Plugin[] {
  return [
    {
      name: "boomer:resvg-wasm-ssr-defer-to-nitro",
      enforce: "pre",
      apply: "build",
      applyToEnvironment(env) {
        return env.name === "ssr";
      },
      resolveId(id) {
        if (id === RESVG_WASM_ID) return { id, external: true };
        return null;
      },
    },
    {
      name: "boomer:resvg-wasm-dev-stub",
      enforce: "pre",
      apply: "serve",
      resolveId(id) {
        if (id === RESVG_WASM_ID) return RESVG_WASM_DEV_VIRTUAL;
        return null;
      },
      load(id) {
        if (id === RESVG_WASM_DEV_VIRTUAL) return "export default null;";
        return null;
      },
    },
  ];
}

// Merge only the small modules shared by the home page and reports. A
// catch-all for src/lib would pull in graphs, full details and developer tools.
const reportModules = new Set([
  "heat",
  "score-display",
  "company-seo",
  "compare-seo",
  "roast-seo",
  "review-pending",
  "metric-evidence",
  "public-metrics",
  "incidents",
  "scoring",
  "methodology",
  "levels",
  "history",
  "ranking",
  "company-display",
  "display-date",
  "safe-text",
  "site",
  "manifest",
  "url-host",
  "scored-companies",
  "roasts",
  "roast-agents",
  "theme",
  "visitor-data",
  "industry",
  "industry-stats",
  "boomer.functions",
  "feedback.functions",
  "company-page.functions",
  "roasts.functions",
  "roast-agents.functions",
]);
function sharedReportModule(id: string) {
  const name = /\/src\/lib\/([^/]+)\.m?[jt]s$/.exec(id)?.[1];
  return name !== undefined && reportModules.has(name);
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  nitro: {
    cloudflare: {
      wrangler: {
        rules: [
          { type: "ESModule", globs: ["**/*.mjs", "**/*.js"] },
          { type: "CompiledWasm", globs: ["**/*.wasm"] },
        ],
      },
    } as { nodeCompat?: boolean; deployConfig?: boolean },
  },
  // The router and lazy panels share many tiny modules. Group only common
  // dependencies on the client so unopened panels stay out of the initial JS.
  vite: {
    define: { __BOOMER_ANALYSIS_BUILD__: JSON.stringify(analysisBuild()) },
    environments: {
      client: {
        build: {
          rolldownOptions: {
            output: {
              strictExecutionOrder: true,
              codeSplitting: {
                includeDependenciesRecursively: false,
                groups: [
                  {
                    name: "framework",
                    tags: ["$initial"],
                    test: /node_modules\/(@tanstack|react|react-dom|scheduler|use-sync-external-store|cookie-es|seroval|seroval-plugins|tslib)\//,
                  },
                  { name: "bootstrap", tags: ["$initial"], test: /\/src\// },
                  {
                    name: "ui-deps",
                    test: /node_modules\/(lucide-react|tailwind-merge|class-variance-authority|clsx|@radix-ui\/react-(slot|compose-refs))\//,
                    minShareCount: 2,
                  },
                  {
                    name: "remote-data",
                    test: /node_modules\/@tanstack\/(react-start|react-query|query-core)\//,
                    minShareCount: 2,
                  },
                  {
                    name: "companies",
                    test: /\/src\/lib\/(search-suggestions|fortune500|cohorts|logos|logo-replacements)\.ts$/,
                  },
                  {
                    name: "common-ui",
                    test: /\/src\/components\/(ui\/(alert|badge|frame)|company-logo|level-artwork|theme-toggle|report-lookup|heat\/(ambient|parts|roasts\/account))\.tsx?$/,
                  },
                  { name: "reports", test: sharedReportModule, minShareCount: 2 },
                ],
              },
            },
          },
        },
      },
    },
  },
  plugins: resvgWasmPlugins(),
});
