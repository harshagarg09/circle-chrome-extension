import { expect, holdAlt, pageUrl, test } from "./fixtures";

test("the service worker starts and the extension pages render", async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.getByRole("heading", { name: "Library" })).toBeVisible();
  await expect(panel.getByText("Nothing saved yet.")).toBeVisible();

  const welcome = await context.newPage();
  await welcome.goto(`chrome-extension://${extensionId}/welcome.html`);
  await expect(welcome.getByRole("heading", { name: "Hi, I'm Circle." })).toBeVisible();
});

test("holding Alt wakes Circle; releasing it puts Circle back to rest", async ({ context, extensionId }) => {
  void extensionId; // ensures the extension is loaded before navigating
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  const html = page.locator("html");
  await expect(html).not.toHaveAttribute("data-circle-active");
  await holdAlt(page);
  await expect(html).toHaveAttribute("data-circle-active", "true");
  // The pointer becomes Circle's ring while Alt is held, and a crosshair while dragging.
  const capture = page.locator("circle-overlay").locator(".capture");
  await expect(capture).toHaveCSS("cursor", /^url\("data:image\/svg\+xml,.*12 12, default$/);
  await page.mouse.move(200, 300);
  await page.mouse.down();
  await page.mouse.move(260, 360, { steps: 4 });
  await expect(capture).toHaveCSS("cursor", "crosshair");
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(html).not.toHaveAttribute("data-circle-active");
});

test("a quick Alt tap or an Alt shortcut does not wake Circle", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await page.keyboard.down("Alt");
  await page.waitForTimeout(60);
  await page.keyboard.up("Alt");
  await page.waitForTimeout(200);
  await expect(page.locator("html")).not.toHaveAttribute("data-circle-active");

  await page.keyboard.down("Alt");
  await page.keyboard.press("d"); // a browser shortcut
  await page.waitForTimeout(250);
  await expect(page.locator("html")).not.toHaveAttribute("data-circle-active");
  await page.keyboard.up("Alt");
});

test("Circle closes its eyes on banking sites", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("netbanking.examplebank.com", "/article.html"));
  await holdAlt(page);
  await expect(page.locator("html")).not.toHaveAttribute("data-circle-active");
  await page.keyboard.up("Alt");
});

test("the welcome page's orb looks toward the pointer, and back to centre when it leaves", async ({ context, extensionId }) => {
  const welcome = await context.newPage();
  await welcome.goto(`chrome-extension://${extensionId}/welcome.html`);
  const orb = welcome.getByTestId("following-orb");
  const box = (await orb.boundingBox())!;
  const view = welcome.viewportSize()!;
  const look = () => orb.evaluate((el) => ({ x: Number((el as HTMLElement).style.getPropertyValue("--look-x")), y: Number((el as HTMLElement).style.getPropertyValue("--look-y")) }));

  await welcome.mouse.move(view.width - 5, box.y + box.height / 2, { steps: 4 });
  await expect.poll(async () => (await look()).x).toBeGreaterThan(8);
  await welcome.mouse.move(5, view.height - 5, { steps: 4 });
  await expect.poll(async () => { const l = await look(); return l.y > 5 && l.x < -1; }).toBe(true);
  await welcome.mouse.move(box.x + box.width / 2, 2, { steps: 4 });
  await expect.poll(async () => (await look()).y).toBeLessThan(-4);

  await welcome.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(async () => Math.abs((await look()).x) + Math.abs((await look()).y)).toBeLessThan(0.5);
});
