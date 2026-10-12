import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "bench/*/src/**/*.test.ts"],
    // Allows `pnpm test` to pass on an empty workspace; real suites land from M0 step 1.
    passWithNoTests: true,
  },
});
