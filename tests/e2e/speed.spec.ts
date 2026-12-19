import type { Page } from "@playwright/test";
import { expect, pageUrl, test } from "./fixtures";

/**
 * Speed targets from the build plan, measured in the page on the real extension.
 * The plan's field targets are tighter than these limits where a headless test browser
 * adds its own overhead; the numbers are printed so drift shows up in CI logs.
 */

/** In the page: when did <circle-overlay> first get this attribute value (performance.now())? */
const watch = (page: Page, attr: string, value: string | RegExp) =>
  page.evaluate(
    ([a, v, isRe]) =>
      new Promise<number>((resolve) => {
        const re = isRe ? new RegExp(v as string) : null;
        const tick = () => {
          const h = document.querySelector("circle-overlay");
          const got = h?.getAttribute(a as string);
          if (got != null && (re ? re.test(got) : got === v)) resolve(performance.now());
          else requestAnimationFrame(tick);
        };
        tick();
      }),
    [attr, value instanceof RegExp ? value.source : value, value instanceof RegExp] as const,
  );
const now = (page: Page) => page.evaluate(() => performance.now());

test("speed: Alt to overlay, selection to 3 actions, action to first words", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  const box = (await page.locator("#p1").boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 20);

  // First press in a tab includes injecting the overlay.
  let seen = watch(page, "data-state", "active");
  let t0 = await now(page);
  await page.keyboard.down("Alt");
  const firstWake = (await seen) - t0 - 150; // minus the deliberate 150 ms hold
  await page.keyboard.up("Alt");
  await expect(page.locator("circle-overlay")).toHaveCount(0);

  // Later presses: the overlay is already there.
  seen = watch(page, "data-state", "active");
  t0 = await now(page);
  await page.keyboard.down("Alt");
  const wake = (await seen) - t0 - 150;

  // Selection to the 3 ready actions.
  const offered = watch(page, "data-actions", /.+/);
  const tClick = await now(page);
  await page.mouse.click(box.x + 60, box.y + 20);
  const toActions = (await offered) - tClick;
  await page.keyboard.up("Alt");

  // Action to first streamed words (local API with the stand-in model).
  const streaming = watch(page, "data-result-status", /streaming|done/);
  const tRun = await now(page);
  await page.keyboard.press("Enter");
  const toWords = (await streaming) - tRun;

  console.log(`speed: first wake +${firstWake.toFixed(0)} ms, wake +${wake.toFixed(0)} ms, actions ${toActions.toFixed(0)} ms, first words ${toWords.toFixed(0)} ms`);
  expect(firstWake).toBeLessThan(100); // plan: overlay visible within 50 ms in the field
  expect(wake).toBeLessThan(50);
  expect(toActions).toBeLessThan(300); // plan: 300 ms
  expect(toWords).toBeLessThan(1200); // plan: 1.2 s (the real model adds its own time)
});
