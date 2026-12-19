// Size budgets for the built extension. Run after `pnpm build:ext`; exits non-zero if any is over.
// The page loader runs on every page, so its budget is tight; the overlay loads only on the first Alt press.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const OUT = new URL("../apps/extension/.output/chrome-mv3/", import.meta.url).pathname;

export const BUDGETS = [
  { file: "content-scripts/content.js", maxKb: 8, why: "runs on every page and frame" },
  { file: "overlay.js", maxKb: 110, why: "injected on the first Alt press in a tab" },
  { file: "background.js", maxKb: 160, why: "the service worker wakes on every action" },
];
const TOTAL_ZIP_MB = 5;

export function checkBudgets(out = OUT) {
  const rows = BUDGETS.map((b) => {
    const buf = readFileSync(join(out, b.file));
    return { ...b, kb: buf.length / 1024, gzipKb: gzipSync(buf).length / 1024 };
  });
  let total = 0;
  const walk = (dir) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else total += s.size;
    }
  };
  walk(out);
  return { rows, totalMb: total / 1024 / 1024 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { rows, totalMb } = checkBudgets();
  let ok = true;
  for (const r of rows) {
    const pass = r.kb <= r.maxKb;
    ok &&= pass;
    console.log(`${pass ? "ok  " : "OVER"} ${r.file.padEnd(28)} ${r.kb.toFixed(1).padStart(6)} KB (${r.gzipKb.toFixed(1)} KB gzipped) / ${r.maxKb} KB  ${r.why}`);
  }
  const zipOk = totalMb <= TOTAL_ZIP_MB;
  ok &&= zipOk;
  console.log(`${zipOk ? "ok  " : "OVER"} whole extension              ${totalMb.toFixed(2).padStart(6)} MB / ${TOTAL_ZIP_MB} MB`);
  process.exit(ok ? 0 : 1);
}
