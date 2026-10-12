import { defineConfig } from "@playwright/test";
import { BASE_URL } from "./src/paths.js";

export default defineConfig({
  testDir: "tests",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1, // latency numbers must not compete for the CPU
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    // The PRD's reference browser is Chrome stable; override with HARNESS_CHANNEL=msedge|chromium.
    channel: process.env.HARNESS_CHANNEL ?? "chrome",
    headless: process.env.HARNESS_HEADED !== "1",
    permissions: ["clipboard-read", "clipboard-write"],
  },
  webServer: {
    command: "pnpm run build && pnpm run serve",
    url: `${BASE_URL}/healthz`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: "e2e", testMatch: /.*\.spec\.ts/ },
    { name: "bench", testMatch: /.*\.bench\.ts/ },
    // Model runtime spike; needs packages/model artifacts. WebGPU flag is harmless where WebGPU
    // is already on and enables it on some headless configurations.
    {
      name: "spike",
      testMatch: /.*\.spike\.ts/,
      use: { launchOptions: { args: ["--enable-unsafe-webgpu"] } },
    },
  ],
});
