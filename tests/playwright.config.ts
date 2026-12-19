import { defineConfig } from "@playwright/test";

/** Saved test pages are served locally; every hostname resolves to this server (see fixtures.ts). */
export const PAGES_PORT = 4310;
/** The API runs locally with the stand-in model and developer sign-in; build the extension with WXT_API_URL=http://localhost:8787 WXT_AUTH_DEV=1. */
export const API_PORT = 8787;

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  webServer: [
    {
      command: `node --experimental-strip-types serve-pages.ts ${PAGES_PORT}`,
      port: PAGES_PORT,
      reuseExistingServer: true,
    },
    {
      command: `pnpm --filter @circle/api exec wrangler dev --port ${API_PORT} --var AI_PROVIDER:mock --var AUTH_DEV:1`,
      url: `http://localhost:${API_PORT}/health`,
      env: { WRANGLER_SEND_METRICS: "false" },
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
