/// <reference types="chrome" />
import { test as base, chromium, type BrowserContext } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PAGES_PORT } from "../playwright.config";

const EXTENSION = resolve(import.meta.dirname, "../../apps/extension/.output/chrome-mv3");

/** Any hostname maps to the local test-page server, so tests can use realistic domains. */
export const pageUrl = (host: string, path = "/") => `http://${host}:${PAGES_PORT}${path}`;

/** A fresh browser profile with Circle installed: one "device". Consent is given unless asked not to. */
export async function launchDevice(opts: { consent?: boolean; settings?: Record<string, unknown> } = {}): Promise<BrowserContext> {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "circle-e2e-")), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 800 },
    permissions: ["clipboard-read", "clipboard-write"],
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, "--host-resolver-rules=MAP * 127.0.0.1"],
  });
  if (opts.consent !== false) {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await worker.evaluate(
      (extra) => chrome.storage.local.set({ "circle.settings": { consent: true, consentAt: Date.now(), telemetry: true, learning: true, suggestions: false, voice: false, pausedUntil: 0, ...extra } }),
      opts.settings ?? {},
    );
  }
  return context;
}

export async function extensionIdOf(context: BrowserContext): Promise<string> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  return new URL(worker.url()).host;
}

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  context: async ({}, use) => {
    const context = await launchDevice();
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    await use(await extensionIdOf(context));
  },
});

export const expect = test.expect;

/** Hold Alt long enough for Circle to wake up (the loader waits 150 ms). */
export async function holdAlt(page: import("@playwright/test").Page, ms = 250) {
  await page.keyboard.down("Alt");
  await page.waitForTimeout(ms);
}
