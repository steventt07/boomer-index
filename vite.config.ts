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
  plugins: resvgWasmPlugins(),
});
