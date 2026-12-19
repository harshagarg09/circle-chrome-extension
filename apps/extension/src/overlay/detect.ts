import type { SelectionType } from "@circle/shared/actions";

/** What Circle thinks a selection is, plus the short label shown on the chip. */
export interface Detected {
  type: SelectionType;
  label: string;
}

export const PRICE_RE =
  /(?:[$€£₹¥]|\bUSD|\bEUR|\bINR|\bRs\.?)\s?\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|EUR|INR|€)\b/i;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
export const DATE_RE = new RegExp(
  `\\b${MONTH}\\s+\\d{1,2}\\b|\\b\\d{1,2}\\s+${MONTH}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*day\\b|\\btomorrow\\b`,
  "i",
);
export const TIME_RE = /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b\d{1,2}:\d{2}\b|\bnoon\b/i;
export const ADDRESS_RE =
  /\b\d{1,5}\s+[A-Za-z0-9.' -]{2,40}\s(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|way|court|ct|place|pl)\b\.?/i;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function textOf(el: Element): string {
  const raw = (el as HTMLElement).innerText ?? el.textContent ?? "";
  return raw.replace(/\s+/g, " ").trim();
}

export function countSentences(text: string): number {
  const matches = text.match(/[^.!?]+[.!?]+(?=\s|$)/g);
  return Math.max(1, matches?.length ?? (text.length > 0 ? 1 : 0));
}

const isTag = (el: Element, ...tags: string[]) => tags.includes(el.tagName.toUpperCase());

export function isEmailHost(hostname: string): boolean {
  return hostname === "mail.google.com" || /(^|\.)outlook\.(live|office|office365)\.com$/.test(hostname);
}

const BLOCKY = "div,p,table,ul,ol,h1,h2,h3,h4,h5,h6,img,blockquote,section,article";

/**
 * A table of data (rows and columns someone might copy), not a table used for page layout.
 * Email and older sites build whole pages from layout tables; those must not count.
 */
export function isDataTable(el: Element): boolean {
  if (el.matches('[role="presentation"],[role="none"]')) return false;
  if (el.matches('[role="table"],[role="grid"],[role="treegrid"]')) return el.querySelectorAll('[role="row"]').length >= 2;
  if (!isTag(el, "TABLE")) return false;
  const table = el as HTMLTableElement;
  const rows = Array.from(table.rows);
  if (rows.length < 2) return false;
  if (table.querySelector("table")) return false; // tables inside tables are layout
  const cols = Math.max(...rows.map((r) => r.cells.length));
  if (cols < 2) return false;
  if (table.tHead || table.caption || table.querySelector("th")) return true;
  const cells = rows.flatMap((r) => Array.from(r.cells));
  const blocky = cells.filter((c) => c.querySelector(BLOCKY)).length;
  if (blocky > cells.length * 0.3) return false; // cells holding paragraphs and images: layout
  const avgText = cells.reduce((n, c) => n + (c.textContent ?? "").trim().length, 0) / cells.length;
  return avgText <= 120;
}

function tableIn(el: Element): Element | null {
  if (isDataTable(el)) return el;
  for (const t of el.querySelectorAll('table,[role="table"],[role="grid"]')) if (isDataTable(t)) return t;
  return null;
}

/** One email in a mail site's message list (a Gmail inbox row, an Outlook list item). */
export const MAIL_ROW = 'tr.zA,[role="row"][data-legacy-thread-id],[role="option"][data-convid],[role="listitem"][data-convid]';

function looksLikeChart(el: Element): boolean {
  if (isTag(el, "CANVAS")) return true;
  if (el.tagName.toLowerCase() === "svg") return el.querySelectorAll("rect,path,circle,line").length >= 3;
  if (!isTag(el, "FIGURE") && !el.matches('[role="img"],[class*="chart" i],[class*="graph" i]')) return false;
  if (el.querySelector("svg,canvas")) return true;
  const caption = el.querySelector("figcaption")?.textContent ?? "";
  if (/\b(figure|fig\.|chart|graph|plot)\b/i.test(caption)) return true;
  return el.matches('[class*="chart" i],[class*="graph" i]');
}

/** Detect the type of a single element. `hostname` lets email pages be recognised. */
export function detectOne(el: Element, hostname = ""): Detected {
  // On mail sites an email is an email, whatever layout tables it's built from.
  if (isEmailHost(hostname) && (el.matches(MAIL_ROW) || el.closest('[data-message-id],.adn,.a3s,[aria-label*="message body" i]'))) {
    return { type: "email", label: el.matches(MAIL_ROW) ? "Email in your inbox" : "Email" };
  }
  const table = tableIn(el);
  if (table) {
    const rows = table.querySelectorAll('tr,[role="row"]').length;
    return { type: "table", label: rows > 0 ? `Table · ${plural(rows, "row")}` : "Table" };
  }
  if (looksLikeChart(el)) {
    const bars = el.querySelectorAll('[class*="bar" i],rect').length;
    return { type: "chart", label: bars >= 2 ? `Chart · ${plural(bars, "bar")}` : "Chart" };
  }
  if (isTag(el, "IMG", "PICTURE") || (isTag(el, "FIGURE") && el.querySelector("img") && textOf(el).length < 200)) {
    return { type: "image", label: "Image" };
  }
  if (isTag(el, "PRE") || (isTag(el, "CODE") && (el.textContent ?? "").includes("\n")) || el.querySelector(":scope > pre")) {
    const lines = (el.textContent ?? "").split("\n").filter((l) => l.trim()).length;
    return { type: "code", label: `Code · ${plural(lines, "line")}` };
  }
  if (isTag(el, "FORM", "INPUT", "SELECT", "TEXTAREA")) {
    const fields = isTag(el, "FORM") ? el.querySelectorAll("input,select,textarea").length : 1;
    return { type: "form", label: `Form · ${plural(fields, "field")}` };
  }
  const text = textOf(el);
  if (text.length <= 40) {
    const price = text.match(PRICE_RE);
    if (price) return { type: "price", label: `Price · ${price[0].trim()}` };
  }
  if (isTag(el, "ADDRESS") || (text.length < 200 && ADDRESS_RE.test(text))) {
    return { type: "address", label: "Address" };
  }
  if (isTag(el, "TIME") || (text.length < 400 && DATE_RE.test(text) && TIME_RE.test(text))) {
    return { type: "event", label: "Date and time" };
  }
  if (isTag(el, "H1", "H2", "H3", "H4", "H5", "H6")) return { type: "text", label: "Heading" };
  if (isTag(el, "UL", "OL")) return { type: "text", label: `List · ${plural(el.children.length, "item")}` };
  if (isTag(el, "LI") || el.matches('[role="listitem"]')) return { type: "text", label: "List item" };
  if (isTag(el, "BLOCKQUOTE")) return { type: "text", label: "Quote" };
  return { type: "text", label: `Paragraph · ${plural(countSentences(text), "sentence")}` };
}

/** Detect the type of a whole selection (one or many elements). */
export function detect(elements: readonly Element[], hostname = ""): Detected {
  if (elements.length === 0) return { type: "text", label: "Nothing" };
  if (elements.length === 1) return detectOne(elements[0]!, hostname);

  const each = elements.map((e) => detectOne(e, hostname));
  if (elements.every((e) => isTag(e, "LI") || e.matches('[role="listitem"]'))) {
    return { type: "text", label: `List · ${plural(elements.length, "item")}` };
  }
  const table = each.find((d) => d.type === "table");
  if (table) return { type: "table", label: `${table.label} + ${plural(elements.length - 1, "block")}` };
  const chart = each.find((d) => d.type === "chart");
  if (chart && elements.length <= 3) return { type: "chart", label: `${chart.label} + text` };
  return { type: "text", label: plural(elements.length, "block") };
}
