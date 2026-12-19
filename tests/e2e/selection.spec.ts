import type { Page } from "@playwright/test";
import { expect, holdAlt, pageUrl, test } from "./fixtures";

/** Test pages and the hostnames they pretend to live on. */
const PAGES: Array<[string, string]> = [
  ["article.html", "sciencenotes.org"],
  ["schedule.html", "registrar.stateuniversity.edu"],
  ["shop.html", "shop.example.com"],
  ["mail.html", "gmail.example.com"],
  ["inbox.html", "gmail.example.com"],
  ["docs.html", "docs.example.com"],
  ["wiki.html", "wiki.example.org"],
  ["divtable.html", "exams.example.edu"],
  ["news.html", "citynews.example.com"],
  ["forum.html", "forum.example.org"],
  ["event.html", "events.example.edu"],
];

const host = (page: Page) => page.locator("circle-overlay");

/** A point inside the first visible text of an element (or its centre), like a real hover. */
async function hoverPoint(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)!;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => ((n.textContent ?? "").trim().length > 3 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
    const text = walker.nextNode();
    if (text) {
      const range = document.createRange();
      range.selectNodeContents(text);
      const r = range.getClientRects()[0];
      if (r && r.width > 0) return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 };
    }
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, selector);
}

test("Gate A: hovering picks the right block on at least 90% of annotated targets", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  let total = 0;
  let correct = 0;
  let typed = 0;
  const misses: string[] = [];

  for (const [file, hostname] of PAGES) {
    await page.goto(pageUrl(hostname, `/${file}`));
    const ids = await page.$$eval("[data-expect]", (els) =>
      els.map((el, i) => {
        if (!el.id) el.id = `expect-${i}`;
        return { id: el.id, type: el.getAttribute("data-expect")! };
      }),
    );
    await holdAlt(page);
    for (const { id, type } of ids) {
      total++;
      const p = await hoverPoint(page, `#${id}`);
      await page.mouse.move(p.x, p.y, { steps: 2 });
      await page.waitForTimeout(60);
      const hugged = await page.$eval(`#${id}`, (el) => el.hasAttribute("data-circle-hug"));
      const hugType = await host(page).getAttribute("data-hug-type");
      if (hugged) correct++;
      if (hugged && hugType === type) typed++;
      if (!hugged || hugType !== type) misses.push(`${file}#${id}: expected ${type}, hugged=${hugged}, type=${hugType}`);
    }
    await page.keyboard.up("Alt");
  }

  const accuracy = correct / total;
  console.log(`Snapping: ${correct}/${total} right block (${Math.round(accuracy * 100)}%), ${typed}/${total} right type`);
  if (misses.length) console.log("Misses:\n  " + misses.join("\n  "));
  expect(accuracy).toBeGreaterThanOrEqual(0.9);
  expect(typed / total).toBeGreaterThanOrEqual(0.85);
});

test("the overlay appears within 100 ms of the 150 ms hold", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await page.keyboard.down("Alt");
  await page.waitForTimeout(250);
  await expect(host(page)).toHaveAttribute("data-state", "active");
  await page.keyboard.up("Alt");
  await expect(host(page)).toHaveCount(0);
});

test("click picks the hugged block; the selection stays after Alt is released; Esc clears it", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("registrar.stateuniversity.edu", "/schedule.html"));
  await holdAlt(page);
  const p = await hoverPoint(page, "#sched td b");
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator("#sched")).toHaveAttribute("data-circle-selected", "");
  await expect(host(page)).toHaveAttribute("data-method", "click");
  await expect(host(page)).toHaveAttribute("data-type", "table");
  await expect(host(page)).toHaveAttribute("data-label", "Table · 5 rows");
  await page.keyboard.up("Alt");
  await expect(host(page)).toHaveAttribute("data-state", "selected");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-circle-selected]")).toHaveCount(0);
  await expect(host(page)).toHaveCount(0);
});

test("dragging a box selects the blocks inside it", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  const p2 = (await page.locator("#p2").boundingBox())!;
  const p3 = (await page.locator("#p3").boundingBox())!;
  await holdAlt(page);
  await page.mouse.move(p2.x - 12, p2.y - 10);
  await page.mouse.down();
  await page.mouse.move(p3.x + p3.width + 12, p3.y + p3.height + 10, { steps: 12 });
  await page.mouse.up();
  await expect(host(page)).toHaveAttribute("data-method", "box");
  await expect(host(page)).toHaveAttribute("data-count", "2");
  await expect(page.locator("#p2")).toHaveAttribute("data-circle-selected", "");
  await expect(page.locator("#p3")).toHaveAttribute("data-circle-selected", "");
  await expect(page.locator("#p1")).not.toHaveAttribute("data-circle-selected");
  await page.keyboard.up("Alt");
});

test("drawing a loop around a chart selects the chart", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  const f = (await page.locator("#fig1").boundingBox())!;
  const cx = f.x + f.width / 2;
  const cy = f.y + f.height / 2;
  const rx = f.width / 2 + 40;
  const ry = f.height / 2 + 24;
  await holdAlt(page);
  await page.mouse.move(cx + rx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 36; i++) {
    const a = (i / 36) * 2 * Math.PI;
    await page.mouse.move(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  await page.mouse.up();
  await expect(host(page)).toHaveAttribute("data-method", "loop");
  await expect(host(page)).toHaveAttribute("data-type", "chart");
  await expect(page.locator("#fig1")).toHaveAttribute("data-circle-selected", "");
  await page.keyboard.up("Alt");
});

test("the page never moves: no layout shift from hover, selection or release", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  const snapshot = () =>
    page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      width: document.documentElement.scrollWidth,
      p2: document.getElementById("p2")!.getBoundingClientRect().toJSON(),
      fig: document.getElementById("fig1")!.getBoundingClientRect().toJSON(),
    }));
  const before = await snapshot();
  await holdAlt(page);
  const p = await hoverPoint(page, "#p2");
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  expect(await snapshot()).toEqual(before);
  await page.keyboard.up("Alt");
  expect(await snapshot()).toEqual(before);
});

test("clicking the page without Alt dismisses a selection", async ({ context, extensionId }) => {
  void extensionId;
  const page = await context.newPage();
  await page.goto(pageUrl("forum.example.org", "/forum.html"));
  await holdAlt(page);
  const p = await hoverPoint(page, "#cm1 .body");
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator("#cm1")).toHaveAttribute("data-circle-selected", "");
  await page.keyboard.up("Alt");
  await page.mouse.click(5, 5);
  await expect(page.locator("[data-circle-selected]")).toHaveCount(0);
});
