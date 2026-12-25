import js from "@eslint/js";
import prettierConfig from "eslint-config-prettier";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      ".output",
      ".vinxi",
      ".oj-cache",
      ".wrangler",
      ".claude/worktrees/**",
      ".worktrees/**",
      "src/routeTree.gen.ts",
      "src/generated/**",
      "drizzle/**",
      "supabase/migrations/**",
    ],
  },
  {
    extends: [js.configs.recommended],
    files: ["scripts/*.mjs", "src/lib/*.mjs", "eslint.config.js"],
    languageOptions: { ecmaVersion: "latest", globals: globals.node },
  },
  {
    files: ["scripts/browser-check.mjs"],
    languageOptions: { globals: { window: "readonly", document: "readonly" } },
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  prettierConfig,
);
