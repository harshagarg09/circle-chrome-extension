import { coverage, insideLoop, type Point, type Rect } from "./geometry";
import { isMeaningful } from "./snap";

/** Candidate blocks for box and loop selection. */
const CANDIDATES =
  "p,li,table,figure,img,picture,video,canvas,pre,blockquote,h1,h2,h3,h4,h5,h6,dl,form,address,svg," +
  '[role="listitem"],[role="table"],[role="grid"],[role="img"],[role="figure"],div,section,article,span';

function toRect(r: DOMRect): Rect {
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

function visibleBlocks(doc: Document, host: Element | null): Element[] {
  const vw = doc.defaultView?.innerWidth ?? 0;
  const vh = doc.defaultView?.innerHeight ?? 0;
  const out: Element[] = [];
  for (const el of Array.from(doc.body?.querySelectorAll(CANDIDATES) ?? [])) {
    if (host && host.contains(el)) continue;
    if (el instanceof SVGElement && el.tagName.toLowerCase() !== "svg") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    if (r.bottom < 0 || r.right < 0 || r.top > vh || r.left > vw) continue;
    if (!isMeaningful(el)) continue;
    out.push(el);
  }
  return out;
}

/** Keep only the outermost elements (drop anything inside another selected element). */
export function outermost(elements: readonly Element[]): Element[] {
  const set = new Set(elements);
  return elements.filter((el) => {
    for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return false;
    return true;
  });
}

/** Blocks with at least 60% of their area inside the dragged box. */
export function blocksInBox(doc: Document, box: Rect, host: Element | null): Element[] {
  const hits = visibleBlocks(doc, host).filter((el) => coverage(toRect(el.getBoundingClientRect()), box) >= 0.6);
  return outermost(hits);
}

/** Blocks inside a drawn loop. */
export function blocksInLoop(doc: Document, loop: readonly Point[], host: Element | null): Element[] {
  const hits = visibleBlocks(doc, host).filter((el) => insideLoop(toRect(el.getBoundingClientRect()), loop));
  return outermost(hits);
}
