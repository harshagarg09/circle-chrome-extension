import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const visibleText = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");

test("has the waitlist form with an email field", () => {
  assert.match(html, /id="waitlist-form"/);
  assert.match(html, /type="email"/);
});

test("copy follows Circle's voice: no exclamation marks or emoji", () => {
  assert.doesNotMatch(visibleText, /!/);
  assert.doesNotMatch(visibleText, /\p{Extended_Pictographic}/u);
});

test("never brands the product as Circle AI", () => {
  assert.doesNotMatch(html, /Circle AI/i);
});

const pro = readFileSync(new URL("../pro.html", import.meta.url), "utf8");
const proJs = readFileSync(new URL("../pro.js", import.meta.url), "utf8");

test("Pro page matches the plan limits and keeps Circle's voice", () => {
  const text = pro.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");
  for (const s of ["25 answers a day", "3 folders", "30 days of history", "$5", "500 answers a day"]) assert.ok(text.includes(s), s);
  assert.doesNotMatch(text, /!/);
});

test("the Pro page sends people to the Library to upgrade, and thanks them after paying", () => {
  assert.match(pro, /choose Go Pro/);
  assert.match(proJs, /paid/);
  assert.doesNotMatch(pro + proJs, /paddle/i);
});

const page = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const text = (h) => h.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");

test("legal pages exist, link to each other and keep Circle's voice", () => {
  for (const f of ["privacy.html", "limited-use.html", "terms.html"]) {
    const h = page(f);
    assert.match(h, /href="\.\/privacy\.html"/);
    assert.match(h, /href="\.\/terms\.html"/);
    assert.doesNotMatch(text(h), /!/);
  }
});

test("the privacy policy states every kind of data the code keeps, with how long", () => {
  const t = text(page("privacy.html"));
  for (const s of ["first 140 characters", "30 days on Free", "13 months", "90 days", "encrypted", "Help improve Circle", "speech recognition", "merchant of record", "18 and over"]) assert.ok(t.includes(s), s);
  // Only what the code really blocks: no promise about health sites.
  assert.doesNotMatch(t, /health/i);
});

test("Limited Use carries Google's required disclosure", () => {
  assert.match(text(page("limited-use.html")), /will adhere to the\s+Google API Services User Data Policy\s*, including the Limited Use requirements/);
});

const skills = readFileSync(new URL("../skills.html", import.meta.url), "utf8");
const skill = readFileSync(new URL("../skill.html", import.meta.url), "utf8");
const skillsJs = readFileSync(new URL("../skills.js", import.meta.url), "utf8");
const build = readFileSync(new URL("../build.mjs", import.meta.url), "utf8");

test("skill pages are built, point at the API and keep Circle's voice", () => {
  for (const f of ["skills.html", "skill.html", "skills.js"]) assert.ok(build.includes(`"${f}"`), f);
  for (const page of [skills, skill]) {
    assert.match(page, /<meta name="circle-api"/);
    assert.match(page, /src="\.\/skills\.js"/);
    const text = page.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");
    assert.doesNotMatch(text, /!/);
    assert.doesNotMatch(text, /Circle AI/i);
  }
});

test("Add to Circle buttons carry only a skill id; the page never builds HTML from skill text", () => {
  assert.match(skillsJs, /"data-circle-skill": s\.id/);
  assert.doesNotMatch(skillsJs, /innerHTML/);
  // The shared page shows the skill's exact words before anyone adds it.
  assert.match(skillsJs, /Exactly what it tells Circle/);
});
