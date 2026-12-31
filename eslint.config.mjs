import js from "@eslint/js";
import nextPlugin from "@next/eslint-plugin-next";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/.next/**",
      "**/.corepack/**",
      "**/.npm-cache/**",
      "**/.pnpm-cache/**",
      "**/.pnpm-state/**",
      "**/.pnpm-store/**",
      "**/node_modules/**",
      "apps/sol/build/**",
      "apps/sol/dist/**",
      "apps/sol/web/vendor/**",
      ".verification/**",
      "fixtures/local/**",
      "supabase/.temp/**",
      "coverage/**",
      "next-env.d.ts",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.check.json",
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { "@next/next": nextPlugin },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      "@next/next/no-html-link-for-pages": "off",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: false },
      ],
    },
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    // A plain page from this computer: there is no image service to go through.
    files: ["apps/sol/web/**/*.tsx"],
    rules: { "@next/next/no-img-element": "off" },
  },
  {
    files: ["apps/sol/test/**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ["apps/sol/web/public/*.js"],
    languageOptions: { globals: globals.browser },
  },
);
