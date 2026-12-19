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

/** Circle a paragraph on the test article, press S, type a note, press Enter. */
async function saveParagraph(page: Page, selector: string, note: string) {
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, selector);
  await page.keyboard.press("s");
  await expect(host(page)).toHaveAttribute("data-save-folders", /Saved/);
  if (note) await page.keyboard.type(note);
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done");
  await expect(host(page)).toHaveAttribute("data-saved-id", /.+/);
}

const openLibrary = async (context: BrowserContext) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${await extensionIdOf(context)}/sidepanel.html`);
  await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();
  return page;
};

test("S saves with a note and a citation; the Library shows, searches and lists it in History", async ({ context }) => {
  const page = await context.newPage();
  await saveParagraph(page, "#p1", "Use for chapter 2");

  const lib = await openLibrary(context);
  const item = lib.getByRole("listitem").filter({ hasText: "180 undergraduates" });
  await expect(item).toBeVisible();
  await expect(item.getByText("Note: Use for chapter 2")).toBeVisible();
  await expect(item.getByText(/^Raman, P\. \(2026, December 2\)\. Why sleep is the secret study tool\. Science Notes\. https:\/\/sciencenotes\.org\/why-sleep-is-the-secret-study-tool$/)).toBeVisible();
  await lib.getByRole("button", { name: "MLA" }).click();
  await expect(item.getByText(/^Raman, Priya\. "Why sleep is the secret study tool\." Science Notes, 2 Dec\. 2026/)).toBeVisible();

  // Search is instant and forgiving.
  await lib.getByRole("searchbox", { name: "Search your Library" }).fill("undergradutes");
  await expect(item).toBeVisible();
  await lib.getByRole("searchbox", { name: "Search your Library" }).fill("photosynthesis");
  await expect(lib.getByText("Nothing matches")).toBeVisible();
  await lib.getByRole("searchbox", { name: "Search your Library" }).fill("");

  // Editing the note in the Library.
  await item.getByRole("button", { name: /Note: Use for chapter 2/ }).click();
  await item.getByRole("textbox", { name: "Note" }).fill("Chapter 2, sleep section");
  await item.getByRole("textbox", { name: "Note" }).press("Enter");
  await expect(item.getByText("Note: Chapter 2, sleep section")).toBeVisible();

  await lib.getByRole("button", { name: "History" }).click();
  await expect(lib.getByText("Saved a passage")).toBeVisible();
  await expect(lib.getByText(/sciencenotes\.org ·/)).toBeVisible();
});

test("a new folder from the Save card, chosen with the arrow keys", async ({ context }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, "#p2");
  await page.keyboard.press("s");
  await expect(host(page)).toHaveAttribute("data-save-folders", "Saved");
  await page.keyboard.press("ArrowDown"); // from "Saved" to "New folder"
  await page.keyboard.type("Thesis");
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-text", "Saved");

  const lib = await openLibrary(context);
  await expect(lib.getByRole("button", { name: /^Thesis/ })).toBeVisible();
  await lib.getByRole("button", { name: /^Thesis/ }).click();
  await expect(lib.getByText("deep sleep the brain replays", { exact: false })).toBeVisible();
  await expect(lib.getByRole("listitem")).toHaveCount(1);
});

test("two devices signed in to one account stay in step", async () => {
  test.setTimeout(90_000);
  const email = `maya+${Date.now()}@university.edu`;
  const laptop = await launchDevice();
  const phone = await launchDevice();
  try {
    // Saved before signing in: it goes up on first sign-in.
    await saveParagraph(await laptop.newPage(), "#p1", "Saved offline first");

    const signIn = async (context: BrowserContext) => {
      const lib = await openLibrary(context);
      await lib.getByRole("button", { name: "Sign in to sync" }).click();
      await lib.getByRole("textbox", { name: "Developer sign-in email" }).fill(email);
      await lib.getByRole("button", { name: "Sign in (development)" }).click();
      await expect(lib.getByText("0 of 25 answers today")).toBeVisible({ timeout: 15_000 });
      return lib;
    };
    const libA = await signIn(laptop);
    const libB = await signIn(phone);

    // The phone has the laptop's item, with its note.
    const onPhone = libB.getByRole("listitem").filter({ hasText: "180 undergraduates" });
    await expect(onPhone.getByText("Note: Saved offline first")).toBeVisible({ timeout: 15_000 });

    // The phone edits the note; the laptop picks it up.
    await onPhone.getByRole("button", { name: /Note:/ }).click();
    await onPhone.getByRole("textbox", { name: "Note" }).fill("Edited on the phone");
    await onPhone.getByRole("textbox", { name: "Note" }).press("Enter");
    await libB.getByRole("button", { name: "Sync now" }).click();
    await expect(libB.getByText("Synced.")).toBeVisible();
    await libA.getByRole("button", { name: "Sync now" }).click();
    await expect(libA.getByText("Note: Edited on the phone")).toBeVisible({ timeout: 10_000 });

    // A save on the laptop reaches the phone.
    await saveParagraph(await laptop.newPage(), "#p3", "");
    await libA.bringToFront();
    await libA.getByRole("button", { name: "Sync now" }).click();
    await expect(libA.getByText("Synced.")).toBeVisible();
    await libB.getByRole("button", { name: "Sync now" }).click();
    await expect(libB.getByText("20-minute nap", { exact: false })).toBeVisible({ timeout: 10_000 });

    // Deleting on the laptop removes it from the phone.
    const napOnLaptop = libA.getByRole("listitem").filter({ hasText: "20-minute nap" });
    await napOnLaptop.getByRole("button", { name: "Delete item" }).click();
    await libA.getByRole("button", { name: "Sync now" }).click();
    await expect(libA.getByText("Synced.")).toBeVisible();
    await libB.getByRole("button", { name: "Sync now" }).click();
    await expect(libB.getByText("20-minute nap", { exact: false })).toHaveCount(0, { timeout: 10_000 });

    // AI answers count toward the account's daily allowance.
    const page = await laptop.newPage();
    await page.goto(pageUrl("sciencenotes.org", "/article.html"));
    await select(page, "#fig1");
    await page.keyboard.press("Enter");
    await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
    await libA.reload();
    await expect(libA.getByText("1 of 25 answers today")).toBeVisible({ timeout: 10_000 });
  } finally {
    await laptop.close();
    await phone.close();
  }
});

test("before Pro is on sale, a signed-in user can ask to be told when it launches, and take it back", async ({ context }) => {
  // The test server has no billing provider set up, so Pro isn't on sale.
  const lib = await openLibrary(context);
  await lib.getByRole("button", { name: "Sign in to sync" }).click();
  await lib.getByRole("textbox", { name: "Developer sign-in email" }).fill(`pro+${Date.now()}@university.edu`);
  await lib.getByRole("button", { name: "Sign in (development)" }).click();
  await expect(lib.getByText("0 of 25 answers today")).toBeVisible({ timeout: 15_000 });

  await expect(lib.getByRole("button", { name: /Go Pro/ })).toHaveCount(0);
  await lib.getByRole("button", { name: "Notify me when Pro launches" }).click();
  await expect(lib.getByText("Thanks. We'll email you when Pro launches.")).toBeVisible();
  await expect(lib.getByTestId("pro-notify-on")).toContainText("founding price");
  await expect(lib.getByRole("button", { name: "Notify me when Pro launches" })).toHaveCount(0);

  await lib.getByTestId("pro-notify-on").getByRole("button", { name: "Undo" }).click();
  await expect(lib.getByRole("button", { name: "Notify me when Pro launches" })).toBeVisible();
});
