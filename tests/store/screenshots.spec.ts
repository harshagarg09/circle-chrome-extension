/// <reference types="chrome" />
import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { expect, extensionIdOf, holdAlt, launchDevice, pageUrl, test } from "../e2e/fixtures";

const OUT = resolve(import.meta.dirname, "../../store");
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

/** The test pages carry markers for tests; screenshots hide nothing but the markers' effects. */
const tidy = (page: Page) =>
  page.addStyleTag({ content: "*{caret-color:transparent} @media (min-width:1100px){main{margin:32px 0 0 96px !important}}" });

test("store screenshots (1280 x 800)", async () => {
  const ctx = await launchDevice();
  const id = await extensionIdOf(ctx);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(pageUrl("sciencenotes.org", "/article.html"));
  await tidy(page);

  // 1. Hold Alt: Circle hugs what you point at.
  const p2 = (await page.locator("#p2").boundingBox())!;
  await page.mouse.move(p2.x + 300, p2.y + 22);
  await page.keyboard.down("Alt");
  await page.waitForTimeout(400);
  await page.mouse.move(p2.x + 305, p2.y + 24, { steps: 3 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/1-hold-alt.png` });
  await page.keyboard.up("Alt");

  // 2. The 3 ready actions.
  await select(page, "#fig1");
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/2-ready-actions.png` });

  // 3. The answer, right where you are.
  await page.keyboard.press("Enter");
  await expect(host(page)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/3-result.png` });
  await page.keyboard.press("Escape");

  // Fill the Library: three saves with notes.
  for (const [sel, note] of [["#p1", "Use for chapter 2: sleep and memory."], ["#fig1", ""], ["#p3", "Compare with the nap study."]] as const) {
    await select(page, sel);
    await page.keyboard.press("s");
    await expect(host(page)).toHaveAttribute("data-save-folders", /Saved/);
    if (sel === "#p1") {
      await page.keyboard.press("ArrowDown");
      await page.keyboard.type("Thesis");
      await page.keyboard.press("Tab");
    }
    if (sel === "#fig1") await page.keyboard.press("ArrowUp"); // from Thesis (last used) up to Saved, so both folders have items
    if (note) {
      await host(page).getByRole("textbox", { name: "Note" }).fill(note);
    }
    await host(page).getByRole("button", { name: /^Save/ }).click();
    await expect(host(page)).toHaveAttribute("data-saved-id", /.+/);
    await page.keyboard.press("Escape");
  }

  // A reply in Gmail, so What I know has something it learned.
  const mail = await ctx.newPage();
  await mail.goto(pageUrl("gmail.example.com", "/mail.html"));
  await select(mail, "#body1");
  await mail.keyboard.press("Enter");
  await expect(host(mail)).toHaveAttribute("data-result-status", "done", { timeout: 15_000 });
  await mail.close();

  // 4. The Library beside the page (composed: the browser draws the real side panel itself).
  const lib = await ctx.newPage();
  await lib.setViewportSize({ width: 400, height: 800 });
  await lib.goto(`chrome-extension://${id}/sidepanel.html`);
  await expect(lib.getByText("Compare with the nap study.")).toBeVisible();
  await lib.waitForTimeout(400);
  await lib.screenshot({ path: `${OUT}/.panel.png` });
  await page.bringToFront();
  await page.setViewportSize({ width: 880, height: 800 });
  await page.reload();
  await tidy(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/.page.png` });
  const compose = await ctx.newPage();
  await compose.setViewportSize({ width: 1280, height: 800 });
  const b64 = (f: string) => readFileSync(`${OUT}/${f}`).toString("base64");
  await compose.setContent(
    `<body style="margin:0;display:flex;background:#fff"><img src="data:image/png;base64,${b64(".page.png")}" width="880" height="800"><div style="width:1px;background:#E3E5E8"></div><img src="data:image/png;base64,${b64(".panel.png")}" width="399" height="800"></body>`,
  );
  await compose.screenshot({ path: `${OUT}/4-library.png` });
  for (const f of [".page.png", ".panel.png"]) rmSync(`${OUT}/${f}`, { force: true }); // working files only

  // 5. What I know.
  const settings = await ctx.newPage();
  await settings.setViewportSize({ width: 1280, height: 800 });
  await settings.goto(`chrome-extension://${id}/settings.html`);
  await settings.getByRole("textbox", { name: "Add a site" }).fill("mybank.example.com");
  await settings.getByRole("button", { name: "Add", exact: true }).click();
  await expect(settings.getByText("You sign emails “Thanks,”")).toBeVisible();
  await expect(settings.getByRole("status")).toBeVisible(); // the confirmation appears...
  await expect(settings.getByRole("status")).toHaveCount(0, { timeout: 8000 }); // ...and fades
  await settings.waitForTimeout(300);
  await settings.screenshot({ path: `${OUT}/5-what-i-know.png` });
  await ctx.close();
});

test("promo images", async ({ browser }) => {
  const fonts = resolve(import.meta.dirname, "../../apps/extension/node_modules");
  const font = (p: string) => `data:font/woff2;base64,${readFileSync(`${fonts}/${p}`).toString("base64")}`;
  const orb = readFileSync(resolve(import.meta.dirname, "../../apps/web/orb.svg"), "utf8");
  const css = `@font-face{font-family:Fraunces;src:url(${font("@fontsource/fraunces/files/fraunces-latin-600-normal.woff2")});font-weight:600}
@font-face{font-family:Inter;src:url(${font("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")});font-weight:100 900}
body{margin:0;font-family:Inter,sans-serif;color:#0E1A3A}
.t{position:relative;overflow:hidden;background:linear-gradient(160deg,#EEF4FF 0%,#FFFFFF 65%);display:flex;align-items:center}
.orb svg{width:100%;height:100%} h1{font-family:Fraunces,serif;font-weight:600;margin:0;line-height:1.02} p{margin:0;color:#3A4560}
.ring{position:absolute;border:3px solid #4C8DFF;border-radius:50%;opacity:.25}`;
  const page = await browser.newPage();
  const shots = [
    { name: "promo-small-440x280", w: 440, h: 280, orb: 80, h1: 29, p: 14, pad: 40, gap: 36 },
    { name: "promo-marquee-1400x560", w: 1400, h: 560, orb: 260, h1: 92, p: 26, pad: 120, gap: 64 },
  ];
  for (const s of shots) {
    await page.setViewportSize({ width: s.w, height: s.h });
    await page.setContent(`<style>${css}</style><div class="t" style="width:${s.w}px;height:${s.h}px;padding:0 ${s.pad}px;box-sizing:border-box;gap:${s.gap}px">
      <div class="ring" style="width:${s.orb * 1.4}px;height:${s.orb * 1.4}px;left:${s.pad - s.orb * 0.2}px;top:${(s.h - s.orb * 1.4) / 2}px"></div>
      <div class="orb" style="width:${s.orb}px;height:${s.orb}px;flex:none">${orb}</div>
      <div><h1 style="font-size:${s.h1}px;white-space:nowrap">Circle anything.</h1><p style="font-size:${s.p}px;margin-top:${s.p * 0.6}px">${s.w < 600 ? "Hold Alt, circle it, done." : "Hold Alt, circle it, and it's done:<br>explain, reply, schedule, copy or save."}</p></div></div>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${OUT}/${s.name}.png` });
  }
});
