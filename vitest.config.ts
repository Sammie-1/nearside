import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Workspace packages resolve to source in tests (matches tsconfig `paths` in bench/*).
    alias: {
      "@nearside/engine": fileURLToPath(new URL("packages/engine/src/index.ts", import.meta.url)),
      "@nearside/toolbox/regex-engines": fileURLToPath(new URL("packages/toolbox/src/regex-engines.ts", import.meta.url)),
      "@nearside/toolbox/sql-load": fileURLToPath(new URL("packages/toolbox/src/sql-load.ts", import.meta.url)),
      "@nearside/toolbox": fileURLToPath(new URL("packages/toolbox/src/index.ts", import.meta.url)),
      "@nearside/adapters": fileURLToPath(new URL("packages/adapters/src/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["packages/*/src/**/*.test.ts", "bench/*/src/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
