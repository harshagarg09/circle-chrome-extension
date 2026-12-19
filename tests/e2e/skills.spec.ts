import type { Page } from "@playwright/test";
import { expect, holdAlt, pageUrl, test } from "./fixtures";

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

test("Add to Circle on circleme.ai installs a skill, which then joins the ready actions on its site", async ({ context, extensionId }) => {
  void extensionId;
  const site = await context.newPage();
  await site.goto(pageUrl("circleme.ai", "/skills.html"));
  await expect(site.locator("html")).toHaveAttribute("data-circle-extension", "1");

  // A malformed id is ignored rather than sent anywhere.
  await site.locator("#bad").click();
  await expect(site.locator("#bad")).not.toHaveAttribute("data-circle-state", /.+/);

  await site.locator("#add").click();
  await expect(site.locator("#add")).toHaveAttribute("data-circle-state", "added");
  await expect(site.locator("#add")).toHaveText("Added to Circle");

  // On a job post, the skill made for that site takes the third ready slot.
  const page = await context.newPage();
  await page.goto(pageUrl("www.linkedin.com", "/job.html"));
  await select(page, "#post");
  await expect(host(page)).toHaveAttribute("data-actions", /^[^,]+,[^,]+,skill:sk_seed000000000001$/);
  await expect(host(page)).toHaveAttribute("data-labels", /\|Job post to tracker row$/);

  await page.keyboard.press("3");
  await expect(host(page)).toHaveAttribute("data-result-action", "skill:sk_seed000000000001");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).toHaveAttribute("data-copied", /Frontend Engineer/); // the table, copied for spreadsheets
  const card = host(page).locator(".skillby");
  await expect(card).toContainText("checked by Circle");
  await expect(host(page).locator(".rtitle").last()).toHaveText("Job post to tracker row");
});

test("a skill made for one site stays out of the card elsewhere", async ({ context, extensionId }) => {
  void extensionId;
  const site = await context.newPage();
  await site.goto(pageUrl("circleme.ai", "/skills.html"));
  await site.locator("#add").click();
  await expect(site.locator("#add")).toHaveAttribute("data-circle-state", "added");

  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, "#fig1");
  await expect(host(page)).not.toHaveAttribute("data-actions", /skill:/);
  await expect(host(page)).not.toHaveAttribute("data-more", /skill:sk_seed000000000001/);
});

test("Save as skill hands the question to the skill editor", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, "#fig1");
  await page.keyboard.type("What does the y axis measure here?");
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });

  const opened = context.waitForEvent("page");
  await host(page).locator(".saveskill").click();
  const editor = await opened;
  await editor.waitForLoadState();
  expect(editor.url()).toContain(`chrome-extension://${extensionId}/settings.html#skills/new?draft=`);
  await expect(editor.getByLabel("Name", { exact: true })).toHaveValue("What does the y axis measure here");
  await expect(editor.getByLabel("Instruction for Circle")).toHaveValue("What does the y axis measure here?");
  await expect(editor.getByLabel(/Sites it's for/)).toHaveValue("sciencenotes.org");
});

test("from Settings: add a skill from the gallery; a skill with a question asks it in the card first", async ({ context, extensionId }) => {
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html#skills`);
  await expect(settings.getByRole("heading", { name: "Skills", exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "Add Reply in a different tone" }).click();
  await expect(settings.getByTestId("installed-skill").filter({ hasText: "Reply in a different tone" })).toBeVisible();

  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await select(page, "#p1");
  // A skill for any site waits under More.
  await expect(host(page)).toHaveAttribute("data-more", /skill:sk_seed000000000024/);
  await page.keyboard.press("Tab");
  await host(page).getByRole("button", { name: /Reply in a different tone/ }).click();
  await expect(host(page)).toHaveAttribute("data-skill-question", /Which tone/);
  await page.keyboard.type("shorter");
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-action", "skill:sk_seed000000000024");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await expect(host(page)).toHaveAttribute("data-result-text", /^Reply in a different tone \(shorter\)/);
});
