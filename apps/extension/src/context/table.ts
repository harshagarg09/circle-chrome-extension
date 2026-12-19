import { isDataTable } from "../overlay/detect";
/** Tables: read them locally (no AI needed for real tables) and write them in every useful format. */

export interface Grid {
  columns: string[];
  rows: string[][];
}

const cellText = (el: Element) => ((el as HTMLElement).innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();

/** The table element inside (or at) a selection, if any. */
/** The first table of data in the selection; layout tables (emails, old sites) don't count. */
export function findTable(elements: readonly Element[]): Element | null {
  for (const el of elements) {
    if (isDataTable(el)) return el;
    for (const t of el.querySelectorAll('table,[role="table"],[role="grid"]')) if (isDataTable(t)) return t;
  }
  return null;
}

/** Read a <table> or an ARIA table into columns and rows. The first row is the header. */
export function readTable(table: Element): Grid | null {
  let rowEls: Element[];
  let cellSel: string;
  if (table.tagName === "TABLE") {
    rowEls = Array.from((table as HTMLTableElement).rows);
    cellSel = "th,td";
  } else {
    rowEls = Array.from(table.querySelectorAll('[role="row"]'));
    cellSel = '[role="cell"],[role="gridcell"],[role="columnheader"],[role="rowheader"]';
  }
  const raw = rowEls
    .map((r) => {
      const cells: string[] = [];
      for (const c of Array.from(r.querySelectorAll(cellSel))) {
        if (c.closest('tr,[role="row"]') !== r) continue; // skip nested tables
        const span = Math.min(Number(c.getAttribute("colspan") ?? 1) || 1, 20);
        cells.push(cellText(c));
        for (let i = 1; i < span; i++) cells.push("");
      }
      return cells;
    })
    .filter((r) => r.some((c) => c !== ""));
  if (raw.length === 0) return null;
  const width = Math.max(...raw.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array<string>(width - r.length).fill("")];
  const [head, ...body] = raw.map(pad);
  return { columns: head!, rows: body };
}

const all = (g: Grid) => [g.columns, ...g.rows];

export function toTsv(g: Grid): string {
  return all(g)
    .map((r) => r.map((c) => c.replace(/[\t\n]/g, " ")).join("\t"))
    .join("\n");
}

export function toCsv(g: Grid): string {
  const q = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return all(g)
    .map((r) => r.map(q).join(","))
    .join("\n");
}

export function toMarkdown(g: Grid): string {
  const esc = (c: string) => c.replace(/\|/g, "\\|");
  const line = (r: string[]) => `| ${r.map(esc).join(" | ")} |`;
  return [line(g.columns), line(g.columns.map(() => "---")), ...g.rows.map(line)].join("\n");
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** HTML for the clipboard, so Sheets, Excel, Docs and Notion keep the columns. */
export function toHtml(g: Grid): string {
  const head = `<tr>${g.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>`;
  const body = g.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("");
  return `<table>${head}${body}</table>`;
}
