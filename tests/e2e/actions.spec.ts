import type { Page } from "@playwright/test";
import { expect, holdAlt, pageUrl, test } from "./fixtures";

const host = (page: Page) => page.locator("circle-overlay");

/** Hold Alt, click an element (Alt+click selects it), then let go of Alt. */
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

test("a chart gets the 3 ready actions, and Enter explains it, streaming", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, "#fig1");
  await expect(host(page)).toHaveAttribute("data-labels", "Explain this chart|Copy as table|Save to folder");
  const outline = host(page).locator(".outline").first();
  await expect(outline).toHaveCSS("opacity", "1");

  await page.keyboard.press("Enter");
  // Choosing an action lets the selection outline go; the answer card stays.
  await expect(outline).toHaveCSS("opacity", "0");
  await expect(host(page)).toHaveAttribute("data-result-action", "explain");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).toHaveAttribute("data-result-text", /In short:/);
});

test("on a real table, key 1 copies it locally with no AI call", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("registrar.stateuniversity.edu", "/schedule.html"));
  await select(page, "#sched");
  await expect(host(page)).toHaveAttribute("data-actions", /^copy-table,/);
  await page.keyboard.press("1");
  await expect(host(page)).toHaveAttribute("data-result-status", "done");
  await expect(host(page)).toHaveAttribute("data-copied", /^Course\tTitle\tDays\tTime\tRoom\n/);
});

test("a date in the page becomes an event: one key opens it in Google Calendar, or download it", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("events.example.edu", "/event.html"));
  await select(page, "#when");
  await expect(host(page)).toHaveAttribute("data-actions", /^add-to-calendar/);
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await page.keyboard.press("Enter"); // the primary button: Add to Google Calendar
  await expect(host(page)).toHaveAttribute("data-calendar-link", /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&.*dates=20261210T173000%2F/);
  await expect(host(page).getByText("Opened in Google Calendar")).toBeVisible();
  await host(page).getByRole("button", { name: "Download event" }).click();
  await expect(host(page)).toHaveAttribute("data-ics", /DTSTART:20261210T173000/);
});

test("an email gets a reply draft; S saves; Esc closes everything", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("gmail.example.com", "/mail.html"));
  await select(page, "#body1");
  await expect(host(page)).toHaveAttribute("data-actions", /^draft-reply/);
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).toHaveAttribute("data-result-text", /Anita/);

  await page.keyboard.press("s");
  await expect(host(page)).toHaveAttribute("data-result-action", "save");
  await expect(host(page)).toHaveAttribute("data-save-folders", /Saved/); // the Save card is open
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-saved-id", /.+/);

  await page.keyboard.press("Escape");
  await expect(host(page)).toHaveCount(0); // Circle takes itself off the page entirely
});

test("typing asks a question about the selection", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("events.example.edu", "/event.html"));
  await select(page, "#desc");
  await page.keyboard.type("Is it free?");
  // The first letter lands in the box too, not just the ones after it.
  await expect(host(page).getByLabel("Ask anything about this")).toHaveValue("Is it free?");
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-action", "ask");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).not.toHaveAttribute("data-sources", /.+/); // the page answered it

  // A follow-up the page can't answer searches the web, and shows where the answer came from.
  await host(page).getByLabel("Ask a follow-up question").fill("Are tickets still available?");
  await host(page).getByLabel("Ask a follow-up question").press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).toHaveAttribute("data-sources", "https://example.com/answer");
  const link = host(page).locator(".sources a");
  await expect(link).toHaveText("Example source about this");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(host(page)).not.toHaveAttribute("data-result-text", /Let me look/);
});

test("with web search off in Settings, follow-ups answer from the page only", async ({ context, extensionId }) => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html#shortcuts`);
  await settings.getByRole("switch", { name: "Search the web for my questions" }).click();
  await expect(settings.getByRole("switch", { name: "Search the web for my questions" })).toHaveAttribute("aria-checked", "false");

  const page = await context.newPage();
  await page.goto(pageUrl("events.example.edu", "/event.html"));
  await select(page, "#desc");
  await page.keyboard.type("Is it free?");
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await host(page).getByLabel("Ask a follow-up question").fill("Are tickets still available?");
  await host(page).getByLabel("Ask a follow-up question").press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).not.toHaveAttribute("data-sources", /.+/);
});
