import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

const RESVG_WASM_ID = "@resvg/resvg-wasm/index_bg.wasm?module";
const RESVG_WASM_VITEST_VIRTUAL = "\0resvg-wasm-vitest";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "resvg-wasm-vitest",
      enforce: "pre",
      resolveId(id) {
        if (id === RESVG_WASM_ID) return RESVG_WASM_VITEST_VIRTUAL;
        return null;
      },
      load(id) {
        if (id === RESVG_WASM_VITEST_VIRTUAL) return "export default null;";
        return null;
      },
    },
  ],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
