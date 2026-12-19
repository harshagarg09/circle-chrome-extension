/// <reference types="chrome" />
import type { BrowserContext, Page } from "@playwright/test";
import { expect, extensionIdOf, holdAlt, launchDevice, pageUrl, test } from "./fixtures";

const host = (page: Page) => page.locator("circle-overlay");

async function select(page: Page, selector: string) {
  await holdAlt(page);
  const box = (await page.locator(selector).boundingBox())!;
  await page.mouse.move(box.x + Math.min(box.width / 2, 60), box.y + Math.min(box.height / 2, 20), { steps: 2 });
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(host(page)).toHaveAttribute("data-state", "selected");
}

/** Hold Alt over the page and report whether Circle woke up. */
async function wakes(page: Page): Promise<boolean> {
  await page.mouse.move(400, 300);
  await holdAlt(page, 400);
  const awake = (await host(page).count()) > 0 && (await host(page).getAttribute("data-state")) === "active";
  await page.keyboard.up("Alt");
  return awake;
}

const settingsPage = async (context: BrowserContext) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${await extensionIdOf(context)}/settings.html`);
  await expect(page.getByRole("heading", { name: "What I know" })).toBeVisible();
  return page;
};

test("nothing is read before consent; Sounds good turns Circle on, and Try it now works on the welcome page", async () => {
  const context = await launchDevice({ consent: false });
  try {
    const id = await extensionIdOf(context);
    const article = await context.newPage();
    await article.goto(pageUrl("sciencenotes.org", "/article.html"));
    expect(await wakes(article)).toBe(false);

    const welcome = await context.newPage();
    await welcome.goto(`chrome-extension://${id}/welcome.html`);
    await expect(welcome.getByRole("heading", { name: "Before we start" })).toBeVisible();
    await expect(welcome.getByText("Nothing is read until you press Sounds good.")).toBeVisible();
    await welcome.getByRole("button", { name: "Sounds good" }).click();
    await expect(welcome.getByText("Try it now")).toBeVisible();

    // Try it now: Alt+click the sentence on the welcome page itself. (Circle's own pages carry no
    // test markers, so the evidence is that Circle stays on the page with a selection after Alt is released.)
    await holdAlt(welcome);
    const t = (await welcome.locator("#try").boundingBox())!;
    await welcome.mouse.move(t.x + 40, t.y + 12, { steps: 2 });
    await welcome.waitForTimeout(80);
    await welcome.mouse.down();
    await welcome.mouse.up();
    await welcome.keyboard.up("Alt");
    await expect(host(welcome)).toHaveCount(1);

    await article.reload();
    expect(await wakes(article)).toBe(true);
  } finally {
    await context.close();
  }
});

test("What I know: a site you add, and a pause, make Circle close its eyes", async ({ context }) => {
  const article = await context.newPage();
  await article.goto(pageUrl("sciencenotes.org", "/article.html"));
  expect(await wakes(article)).toBe(true);

  const settings = await settingsPage(context);
  await settings.getByRole("textbox", { name: "Add a site" }).fill("https://www.sciencenotes.org/anything");
  await settings.getByRole("button", { name: "Add", exact: true }).click();
  await expect(settings.getByRole("button", { name: "Stop blocking sciencenotes.org" })).toBeVisible();
  await article.bringToFront();
  await expect.poll(() => wakes(article)).toBe(false);

  await settings.getByRole("button", { name: "Stop blocking sciencenotes.org" }).click();
  await article.bringToFront();
  await expect.poll(() => wakes(article)).toBe(true);

  await settings.getByRole("button", { name: "Pause Circle for 1 hour" }).click();
  await article.bringToFront();
  await expect.poll(() => wakes(article)).toBe(false);
  await settings.getByRole("button", { name: /Paused until .* Resume/ }).click();
  await article.bringToFront();
  await expect.poll(() => wakes(article)).toBe(true);
});

test("Gmail: the draft uses the sign-off learned from your own email, goes into the reply box, and What I know shows what was learned", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("gmail.example.com", "/mail.html"));
  await select(page, "#body1");
  await expect(host(page)).toHaveAttribute("data-actions", /^draft-reply/);
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).toHaveAttribute("data-result-text", /Thanks,\nMaya$/);
  await expect(host(page).getByText("Used your usual sign-off")).toBeVisible();
  await expect(host(page).getByText("I never send. You review it in Gmail and press Send.")).toBeVisible();

  await page.keyboard.press("Enter"); // Put in Gmail
  await expect(host(page)).toHaveAttribute("data-inserted", "1");
  const compose = page.locator("#compose");
  await expect(compose).toBeVisible();
  await expect(compose).toContainText("Hi Anita,");
  await expect(compose).toContainText("Maya Rao · PhD student"); // the signature is still there, below the draft

  const settings = await settingsPage(context);
  await expect(settings.getByText("You sign emails “Thanks,”")).toBeVisible();
  await expect(settings.getByText("Your name is Maya")).toBeVisible();
  await settings.getByRole("button", { name: "Forget: You sign emails “Thanks,”" }).click();
  await expect(settings.getByText("You sign emails “Thanks,”")).toHaveCount(0);

  // Forgotten stays forgotten: the next draft doesn't use it, even though the thread still shows it.
  await page.bringToFront();
  await page.reload();
  await select(page, "#body1");
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).toHaveAttribute("data-result-text", /Best,\nMaya$/);
});

test("thumbs down offers to share the example, shows what's sent, and sends it only on Share", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, "#fig1");
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await host(page).getByRole("button", { name: "No, this wasn't right" }).click();
  await expect(host(page).getByText("Share this example?")).toBeVisible();
  await expect(host(page).getByText(/What you circled:/)).toBeVisible();
  await expect(host(page).getByText(/My answer:/)).toBeVisible();
  await expect(host(page)).not.toHaveAttribute("data-shared", "1");
  await host(page).getByRole("textbox", { name: "What was wrong" }).fill("It mixed up the hours");
  await host(page).getByRole("button", { name: "Share", exact: true }).click();
  await expect(host(page)).toHaveAttribute("data-shared", "1");
  await expect(host(page).getByText("Thanks. Shared once, and deleted after 90 days.")).toBeVisible();
});

test("usage stats are only names, timings and a domain: never page text", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, "#p1");
  await page.keyboard.press("2");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });

  const worker = context.serviceWorkers()[0]!;
  const recent = (await worker.evaluate(async () => (await chrome.storage.local.get("circle.telemetry.recent"))["circle.telemetry.recent"])) as {
    event: string;
    properties: Record<string, unknown>;
  }[];
  const names = recent.map((e) => e.event);
  for (const n of ["circle_started", "selection_made", "actions_offered", "action_chosen", "result_shown"]) expect(names).toContain(n);
  const all = JSON.stringify(recent);
  expect(all).not.toMatch(/undergraduates|Why sleep|article\.html|http/);
  expect(recent.find((e) => e.event === "circle_started")!.properties.domain).toBe("sciencenotes.org");
  expect(recent.find((e) => e.event === "action_chosen")!.properties.position).toBe("2");

  // Turning it off stops collection and clears what wasn't sent.
  const settings = await settingsPage(context);
  await settings.getByRole("switch", { name: "Help improve Circle" }).click();
  await expect(settings.getByRole("switch", { name: "Help improve Circle" })).toHaveAttribute("aria-checked", "false");
  await expect.poll(async () => worker.evaluate(async () => (await chrome.storage.local.get("circle.telemetry.recent"))["circle.telemetry.recent"] ?? null)).toBeNull();
});

test("hold Alt and speak: listening while Alt is held, and releasing asks about the block", async () => {
  const context = await launchDevice({ settings: { voice: true } });
  try {
    const page = await context.newPage();
    await page.goto(pageUrl("sciencenotes.org", "/article.html"));
    const box = (await page.locator("#p1").boundingBox())!;
    await page.mouse.move(box.x + 60, box.y + 20);
    await page.keyboard.down("Alt"); // the mouse stays still: Circle hugs what's under it anyway
    await expect(host(page)).toHaveAttribute("data-voice", /.+/, { timeout: 3000 }); // listening (or the headless browser has no microphone)

    // Stand in for the speech recognizer: what the user said arrives through the background, like real speech.
    const worker = context.serviceWorkers()[0]!;
    const say = (text: string, final: boolean) =>
      worker.evaluate(
        async ([t, f]) => {
          const [tab] = (await chrome.tabs.query({})).filter((x: chrome.tabs.Tab) => x.url?.includes("article.html"));
          await chrome.tabs.sendMessage(tab!.id!, { type: "circle/voice/text", text: t, final: f });
        },
        [text, final] as const,
      );
    await say("How big was the study", false);
    await expect(host(page)).toHaveAttribute("data-voice-text", "How big was the study");
    await page.keyboard.up("Alt");
    await say("How big was the study", true);

    await expect(host(page)).toHaveAttribute("data-method", "voice");
    await expect(host(page)).toHaveAttribute("data-result-action", "ask");
    await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
    await expect(host(page)).toHaveAttribute("data-result-text", /How big was the study/);
  } finally {
    await context.close();
  }
});

test("Gmail: no hover box chasing the pointer, and emails built from tables stay emails", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("gmail.example.com", "/inbox.html"));
  const row = (await page.locator("#row1").boundingBox())!;
  await page.mouse.move(row.x + 80, row.y + row.height / 2);
  await page.keyboard.down("Alt");
  await expect(host(page)).toHaveAttribute("data-state", "active");
  await page.mouse.move(row.x + 90, row.y + row.height / 2, { steps: 3 });
  await page.waitForTimeout(150);
  await expect(host(page).locator(".hug")).toBeHidden(); // nothing drawn while pointing
  await page.mouse.click(row.x + 90, row.y + row.height / 2);
  await page.keyboard.up("Alt");
  await expect(host(page)).toHaveAttribute("data-type", "email");
  await expect(host(page)).toHaveAttribute("data-label", "Email in your inbox");
  await expect(page.locator("#row1")).toHaveAttribute("data-circle-selected", "");

  // A newsletter made of layout tables: Email, and its actions are email actions, not Copy as table first.
  await page.goto(pageUrl("gmail.example.com", "/mail.html"));
  await select(page, "#body2 p:first-of-type");
  await expect(host(page)).toHaveAttribute("data-type", "email");
  await expect(host(page)).not.toHaveAttribute("data-actions", /^copy-table/);
});

test("after Circle is updated, a fresh loader takes over open tabs, and a disconnected copy says to reload", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("gmail.example.com", "/mail.html"));
  await select(page, "#body2 p:first-of-type"); // the overlay is now loaded in this tab
  await page.keyboard.press("Escape");
  const first = await page.evaluate(() => document.documentElement.dataset.circleLoader);

  // What the background does for open tabs after an update: inject this version's loader again.
  const worker = context.serviceWorkers()[0]!;
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: "*://gmail.example.com/*" });
    for (const cs of chrome.runtime.getManifest().content_scripts ?? []) {
      if (cs.matches?.includes("<all_urls>")) await chrome.scripting.executeScript({ target: { tabId: tab!.id!, allFrames: true }, files: cs.js! });
    }
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.circleLoader)).not.toBe(first);
  await select(page, "#body2 p:first-of-type");
  await expect(host(page)).toHaveAttribute("data-actions", /draft-reply/);
  await expect(page.locator("circle-overlay")).toHaveCount(1);
  await page.keyboard.press("Escape");

  // If the extension goes away under the page (reloaded in chrome://extensions, and nothing
  // fresh arrives), Alt no longer half-works: Circle says how to get it back.
  await worker.evaluate(() => chrome.runtime.reload()).catch(() => undefined);
  await page.waitForTimeout(1000);
  await page.keyboard.down("Alt");
  await page.waitForTimeout(250);
  await page.keyboard.up("Alt");
  await expect(page.getByRole("status").filter({ hasText: "Circle was updated. Reload this page to use it here." })).toBeVisible();
  await expect(page.locator('circle-overlay[data-state="active"]')).toHaveCount(0);
});
