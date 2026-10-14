// @ts-check
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/coverage/**",
      "**/node_modules/**",
      "**/test-results/**",
      "bench/results/**",
      "bench/harness/extension-dist/**",
      "bench/harness/extension-test-build/**",
      "**/.venv/**",
      "packages/model/artifacts/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["*.js", "*.ts"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      // CLAUDE.md: no default exports except where a framework requires them (config files below).
      "no-restricted-syntax": [
        "error",
        { selector: "ExportDefaultDeclaration", message: "Use named exports." },
      ],
      // NFR-7 / NFR-10: content must never reach console output. Product code has no console at all.
      "no-console": "error",
    },
  },
  {
    // Config files: frameworks require default exports; not part of any package tsconfig.
    files: ["*.config.{js,ts}", "**/*.config.{js,ts}"],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    // CLI scripts and benchmark tooling may print (never paste content; synthetic data only).
    files: ["scripts/**", "bench/**", "packages/*/tools/**"],
    languageOptions: { globals: globals.node },
    rules: {
      "no-console": "off",
      // PasteBench templates are written as tagged-template statements: b.t`...`;
      "@typescript-eslint/no-unused-expressions": ["error", { allowTaggedTemplates: true }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  {
    // Harness-only MV3 extension stub: plain browser/extension scripts.
    files: ["bench/harness/extension-stub/**"],
    languageOptions: { globals: { ...globals.browser, ...globals.webextensions } },
  },
  {
    // Last, so no later block (e.g. bench/**) re-enables a rule that needs type information.
    files: ["**/*.js"],
    ...tseslint.configs.disableTypeChecked,
  },
);
