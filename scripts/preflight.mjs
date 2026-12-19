// Release check for a store build. Run after `pnpm zip:ext` with the production settings:
//   node scripts/preflight.mjs
// Fails on anything that must never reach the Chrome Web Store; warns on things that probably shouldn't.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkBudgets } from "./budgets.mjs";

const OUT = new URL("../apps/extension/.output/chrome-mv3/", import.meta.url).pathname;
const EXPECTED_PERMISSIONS = ["alarms", "contextMenus", "identity", "offscreen", "scripting", "sidePanel", "storage", "unlimitedStorage"];

const results = [];
const check = (level, ok, text) => results.push({ level: ok ? "ok" : level, text });

const files = [];
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|html|json|css)$/.test(f)) files.push(p);
  }
};
walk(OUT);
const code = files.map((f) => readFileSync(f, "utf8")).join("\n");
const manifest = JSON.parse(readFileSync(join(OUT, "manifest.json"), "utf8"));

// Must pass
check("FAIL", /^\d+(\.\d+){0,3}$/.test(manifest.version), `manifest version ${manifest.version} is numeric (Chrome needs 1 to 4 numbers)`);
check("FAIL", manifest.manifest_version === 3, "Manifest V3");
check("FAIL", manifest.name.length <= 75 && manifest.short_name?.length <= 12, `name "${manifest.name}" (75 max) and short name "${manifest.short_name}" (12 max)`);
const perms = [...(manifest.permissions ?? [])].sort();
check("FAIL", JSON.stringify(perms) === JSON.stringify(EXPECTED_PERMISSIONS), `permissions are exactly the reviewed list (${perms.join(", ")})`);
check("FAIL", JSON.stringify(manifest.host_permissions) === JSON.stringify(["<all_urls>"]), "host access is <all_urls> only (justified in the listing)");
check("FAIL", !code.includes("CIRCLE-DEV-BUILD"), "developer sign-in is not built in (no WXT_AUTH_DEV)");
check("FAIL", !/https?:\/\/(localhost|127\.0\.0\.1)/.test(code), "no localhost addresses (WXT_API_URL points at the real API)");
check("FAIL", code.includes("https://api.circleme.ai") || /https:\/\/api\.[a-z0-9.-]+/.test(code), "the API address is https");
check("FAIL", !/\beval\(|new Function\(/.test(code.replace(/[a-zA-Z]eval\(/g, "")), "no eval or new Function (store policy: no remotely hosted or generated code)");
check("FAIL", !/<script[^>]+src=["']https?:/i.test(code), "no scripts loaded from the web");
check("FAIL", !!manifest.icons?.["128"], "128 px icon present");
check("FAIL", (manifest.description ?? "").length > 0 && manifest.description.length <= 132, `description is 1 to 132 characters (${(manifest.description ?? "").length})`);

// Should pass
check("WARN", /\d+-[a-z0-9]+\.apps\.googleusercontent\.com/.test(code), "Google client id is built in (WXT_GOOGLE_CLIENT_ID)");
// A Microsoft client id is a GUID; Circle's own fixed ids all start with zeros.
const guids = (code.match(/"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"/gi) ?? []).filter((g) => !g.startsWith('"00000000'));
check("WARN", guids.length > 0, "Microsoft sign-in is built in (WXT_MICROSOFT_CLIENT_ID)");
check("WARN", /phc_[A-Za-z0-9]{10,}/.test(code), "PostHog key is built in (WXT_POSTHOG_KEY); without it no usage stats are collected");

const { rows, totalMb } = checkBudgets(OUT);
for (const r of rows) check("FAIL", r.kb <= r.maxKb, `${r.file}: ${r.kb.toFixed(1)} KB of ${r.maxKb} KB`);
check("FAIL", totalMb <= 5, `whole extension ${totalMb.toFixed(2)} MB of 5 MB`);

for (const r of results) console.log(`${r.level.padEnd(4)} ${r.text}`);
const fails = results.filter((r) => r.level === "FAIL").length;
const warns = results.filter((r) => r.level === "WARN").length;
console.log(`\n${fails ? `${fails} problem(s): not ready for the store.` : "Ready for the store."}${warns ? ` ${warns} warning(s).` : ""}`);
process.exit(fails ? 1 : 0);
