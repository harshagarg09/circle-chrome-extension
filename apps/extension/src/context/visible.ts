/**
 * Visible text only. Hidden text (display:none, zero size, off screen, aria-hidden)
 * is a common way to smuggle instructions to AI tools, so it never reaches the model.
 */
function hiddenByStyle(el: Element, cache: Map<Element, boolean>): boolean {
  const known = cache.get(el);
  if (known !== undefined) return known;
  let hidden = false;
  const view = el.ownerDocument.defaultView;
  if (el.getAttribute("aria-hidden") === "true" || (el as HTMLElement).hidden) hidden = true;
  else if (view) {
    const s = view.getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || s.visibility === "collapse") hidden = true;
    else if (s.opacity !== "" && Number(s.opacity) === 0) hidden = true;
    else if (parseFloat(s.fontSize) < 3) hidden = true;
    else if (s.clipPath === "inset(50%)" || s.clip === "rect(0px, 0px, 0px, 0px)") hidden = true;
    else {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right < -500 || r.bottom < -500 || r.left > view.innerWidth + 5000)) hidden = true;
    }
  }
  if (!hidden && el.parentElement) hidden = hiddenByStyle(el.parentElement, cache);
  cache.set(el, hidden);
  return hidden;
}

/** Longest alt text kept: enough for a heading or label drawn as a picture, too short to carry a payload. */
const MAX_ALT = 120;

/**
 * Words drawn as pictures. Marketing emails often set headings and labels ("BluChips
 * Balance") as images in a custom font; without their alt text the numbers under them
 * lose their meaning. Hidden images and tracking pixels are skipped, and the text is
 * marked as coming from an image.
 */
function imageText(img: HTMLImageElement, cache: Map<Element, boolean>): string {
  const alt = (img.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
  if (!alt || hiddenByStyle(img, cache)) return "";
  const r = img.getBoundingClientRect();
  const w = r.width || Number(img.getAttribute("width")) || 0;
  const h = r.height || Number(img.getAttribute("height")) || 0;
  if ((w > 0 && w <= 2) || (h > 0 && h <= 2)) return "";
  return ` [image: ${alt.slice(0, MAX_ALT)}] `;
}

const BLOCKISH = /^(P|DIV|LI|TR|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|FIGCAPTION|FIGURE|UL|OL|TABLE|DT|DD|BR)$/;

/** Visible text of one element, with paragraph breaks kept. */
export function visibleText(root: Element, max = 20_000): string {
  const cache = new Map<Element, boolean>();
  const out: string[] = [];
  let size = 0;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.currentNode as Node | null; node && size < max; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "NOSCRIPT") continue;
      if (BLOCKISH.test(el.tagName)) out.push("\n");
      if (el.tagName === "TD" || el.tagName === "TH") out.push("\t");
      if (el.tagName === "IMG") {
        const alt = imageText(el as HTMLImageElement, cache);
        if (alt) {
          out.push(alt);
          size += alt.length;
        }
      }
      continue;
    }
    const parent = node.parentElement;
    if (!parent || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(parent.tagName) || hiddenByStyle(parent, cache)) continue;
    const t = (node.textContent ?? "").replace(/[ \t\r\n]+/g, " ");
    if (t.trim()) {
      out.push(t);
      size += t.length;
    }
  }
  return out
    .join("")
    .replace(/[ \t]*\n[ \t\n]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\t+/gm, "")
    .trim()
    .slice(0, max);
}

/** Visible text of several elements, separated by blank lines. */
export function visibleTextOf(elements: readonly Element[], max = 20_000): string {
  return elements
    .map((el) => visibleText(el, max))
    .filter(Boolean)
    .join("\n\n")
    .slice(0, max);
}
