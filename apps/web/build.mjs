// Copies the static site to dist/ and points it at the API given in CIRCLE_API_URL.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const files = ["index.html", "privacy.html", "limited-use.html", "terms.html", "pro.html", "pro.js", "styles.css", "app.js", "orb.svg", "skills.html", "skill.html", "skills.js"];
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
for (const f of files) cpSync(f, `dist/${f}`);

const api = process.env.CIRCLE_API_URL;
if (api) {
  for (const page of ["index.html", "skills.html", "skill.html"]) {
    const html = readFileSync(`dist/${page}`, "utf8").replace(
      /<meta name="circle-api" content="[^"]*" \/>/,
      `<meta name="circle-api" content="${api}" />`,
    );
    writeFileSync(`dist/${page}`, html);
  }
}
// Company details for the legal pages. A release build (RELEASE=1) refuses to publish placeholders.
const legal = {
  COMPANY_NAME: process.env.COMPANY_NAME,
  COMPANY_ADDRESS: process.env.COMPANY_ADDRESS,
  CONTACT_EMAIL: process.env.CONTACT_EMAIL,
  EFFECTIVE_DATE: process.env.EFFECTIVE_DATE,
  GOVERNING_LAW: process.env.GOVERNING_LAW,
};
for (const page of ["privacy.html", "limited-use.html", "terms.html"]) {
  let html = readFileSync(`dist/${page}`, "utf8");
  for (const [key, value] of Object.entries(legal)) {
    if (value) html = html.replaceAll(`{{${key}}}`, value.replace(/[<>"&]/g, ""));
  }
  const left = [...new Set(html.match(/\{\{[A-Z_]+\}\}/g) ?? [])];
  if (left.length && process.env.RELEASE === "1") throw new Error(`${page} still has ${left.join(", ")}; set them before a release build.`);
  writeFileSync(`dist/${page}`, html);
}

console.log(`Built website to dist/${api ? ` (API: ${api})` : ""}`);
