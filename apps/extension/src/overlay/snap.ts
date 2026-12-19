import { isDataTable, isEmailHost, MAIL_ROW, PRICE_RE } from "./detect";

/**
 * Snapping: from the element under the pointer, find the block the user most
 * likely means (a paragraph, table, figure, list item, card, price...).
 */

const BLOCK_TAGS = new Set([
  "P", "LI", "TABLE", "FIGURE", "IMG", "PICTURE", "VIDEO", "CANVAS", "PRE", "BLOCKQUOTE",
  "H1", "H2", "H3", "H4", "H5", "H6", "DL", "FORM", "ADDRESS", "DETAILS", "TIME",
]);

/** Parts that belong to a larger whole: pick the whole. */
const CLIMB_TO: Record<string, string> = {
  TD: "table", TH: "table", TR: "table", THEAD: "table", TBODY: "table", TFOOT: "table", CAPTION: "table",
  FIGCAPTION: "figure", DT: "dl", DD: "dl", SUMMARY: "details",
};

const CARD_CLASS = /(^|[\s_-])(card|product|tile|result|listing|item|post|comment|message)([\s_-]|$)/i;

/** Elements Circle never snaps to or into. */
const SKIP_TAGS = new Set(["HTML", "BODY", "HEAD", "SCRIPT", "STYLE", "NOSCRIPT"]);

export interface SnapContext {
  /** Viewport area in px²; blocks larger than 70% of it are too big to mean anything. */
  viewportArea: number;
  /** Our own overlay host, never selectable. */
  host?: Element | null;
  /** Page hostname; on Gmail and Outlook, a whole message body is one block. */
  hostname?: string;
}

/** Message bodies in Gmail (.a3s) and Outlook on the web (aria-label "Message body"). */
const EMAIL_BODY = '.a3s,[aria-label="Message body" i],[aria-label*="message body" i]';

function rectArea(el: Element): number {
  const r = el.getBoundingClientRect();
  return r.width * r.height;
}

/** Direct text (not counting children) in an element, whitespace-collapsed. */
export function ownTextLength(el: Element): number {
  let n = 0;
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) n += (node.textContent ?? "").replace(/\s+/g, " ").trim().length;
  }
  return n;
}

function isBlockDisplay(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  if (!view) return true;
  const d = view.getComputedStyle(el).display;
  return d !== "inline" && d !== "contents";
}

/** Is this element a meaningful block on its own? */
export function isMeaningful(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (SKIP_TAGS.has(tag)) return false;
  if (tag === "TABLE") return isDataTable(el);
  if (BLOCK_TAGS.has(tag)) return true;
  if (el.tagName.toLowerCase() === "svg") return true;
  if (el.matches('[role="table"],[role="grid"]')) return isDataTable(el);
  if (el.matches('[role="listitem"],[role="img"],[role="figure"],[role="article"]')) return true;
  if (!isBlockDisplay(el)) return false;
  // Generic containers count when they carry their own text, or look like a card.
  if (ownTextLength(el) >= 40) return true;
  const cls = typeof el.className === "string" ? el.className : "";
  if (CARD_CLASS.test(cls) && (el.textContent ?? "").trim().length > 0) return true;
  return false;
}

function outermostSvg(el: Element): Element {
  let svg: Element = el;
  for (let n: Element | null = el; n; n = n.parentElement) {
    if (n.tagName.toLowerCase() === "svg") svg = n;
  }
  return svg;
}

/** A chart's svg or canvas, or an image, is better selected with its figure and caption. */
function preferFigure(el: Element): Element {
  const tag = el.tagName.toLowerCase();
  if (["img", "picture", "canvas", "svg", "video"].includes(tag)) {
    const fig = el.closest("figure,[role='figure']");
    if (fig) return fig;
  }
  return el;
}

const GENERIC = new Set(["DIV", "SPAN", "SECTION"]);

/**
 * A plain text container inside a small card (a comment, a product, a search result)
 * means the card: its author line or price belongs with the text.
 */
function preferCard(el: Element, viewportArea: number): Element {
  if (!GENERIC.has(el.tagName.toUpperCase())) return el;
  let n = el.parentElement;
  for (let i = 0; n && i < 2; i++, n = n.parentElement) {
    const cls = typeof n.className === "string" ? n.className : "";
    if (!CARD_CLASS.test(cls)) continue;
    if (viewportArea > 0 && rectArea(n) > 0.4 * viewportArea) return el;
    return n;
  }
  return el;
}

/** The smallest element (at most 3 levels up) whose whole text is a price, like "$129.99". */
function priceAt(el: Element): Element | null {
  let n: Element | null = el;
  for (let i = 0; n && i < 3; i++, n = n.parentElement) {
    const t = (n.textContent ?? "").replace(/\s+/g, " ").trim();
    if (t.length > 40) return null;
    if (PRICE_RE.test(t)) return n;
  }
  return null;
}

/**
 * Main entry: the block to hug for the element under the pointer.
 * Returns null when nothing sensible is there (our own overlay, the page background).
 */
export function snapTarget(start: Element | null, ctx: SnapContext): Element | null {
  if (!start || SKIP_TAGS.has(start.tagName.toUpperCase())) return null;
  if (ctx.host && (start === ctx.host || ctx.host.contains(start))) return null;

  // 0. On mail sites, anything inside a message body selects the whole message.
  if (ctx.hostname && isEmailHost(ctx.hostname)) {
    const body = start.closest(EMAIL_BODY);
    if (body) return body;
    // In the inbox, one row is one email, never the whole list.
    const row = start.closest(MAIL_ROW);
    if (row) return row;
  }

  // 1. Prices win: a short element that is exactly a price.
  const price = priceAt(start);
  if (price) return price;

  // 2. Inside an svg drawing: take the whole drawing (and its figure).
  let el: Element = start;
  if (el instanceof SVGElement && el.tagName.toLowerCase() !== "svg") el = outermostSvg(el);

  // 3. Table cells, captions and similar parts: take the whole.
  //    Only for tables of data: a layout table's cell is just a container, so keep climbing.
  const whole = CLIMB_TO[el.tagName.toUpperCase()];
  if (whole) {
    const target = el.closest(whole);
    if (target && (whole !== "table" || isDataTable(target))) return target;
  }
  const roleWhole = el.closest('[role="row"],[role="cell"],[role="gridcell"],[role="columnheader"]');
  if (roleWhole) {
    const grid = roleWhole.closest('[role="table"],[role="grid"]');
    if (grid && isDataTable(grid)) return grid;
  }

  // 4. Climb to the first meaningful block that is not too big.
  const tooBig = 0.7 * ctx.viewportArea;
  for (let n: Element | null = el; n && !SKIP_TAGS.has(n.tagName.toUpperCase()); n = n.parentElement) {
    if (!isMeaningful(n)) continue;
    const candidate = preferCard(preferFigure(n), ctx.viewportArea);
    if (ctx.viewportArea > 0 && rectArea(candidate) > tooBig) return null;
    return candidate;
  }
  return null;
}
