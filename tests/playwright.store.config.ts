import { defineConfig } from "@playwright/test";
import { PAGES_PORT } from "./playwright.config";

/**
 * Store screenshots and promo images (not part of CI). Build the extension against the
 * example API first:  WXT_API_URL=http://localhost:8790 pnpm build:ext
 * then:               pnpm --filter @circle/e2e store
 */
export default defineConfig({
  testDir: "./store",
  timeout: 90_000,
  workers: 1,
  reporter: [["list"]],
  webServer: [
    { command: `node --experimental-strip-types serve-pages.ts ${PAGES_PORT}`, port: PAGES_PORT, reuseExistingServer: true },
    { command: "node store/example-api.mjs 8790", url: "http://localhost:8790/health", reuseExistingServer: true },
  ],
});
