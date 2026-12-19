import type { AiActionId, PageContext, SelectionPayload } from "@circle/shared/ai";
import { domainOf } from "@circle/shared/events";
import type { CircleSelection } from "../overlay/types";
import { visibleText, visibleTextOf } from "./visible";

/** Actions that read the whole page, not just the selection's neighbourhood. */
const NEEDS_FULL_PAGE: readonly AiActionId[] = ["ask"];

const meta = (doc: Document, sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content?.trim() || undefined;

function mainContent(doc: Document): Element {
  return doc.querySelector("main, article, [role='main']") ?? doc.body;
}

/** The section around the selection: the nearest section, article or main that is meaningfully bigger. */
function around(elements: readonly Element[]): string | undefined {
  const first = elements[0];
  const container = first?.closest("section, article, main, [role='main']");
  if (!container) return undefined;
  const text = visibleText(container, 3000);
  return text.length > 0 ? text : undefined;
}

/** The 4-layer context: selection, cheap page signals, full text when needed (memory is added by the session). */
export function buildPageContext(sel: CircleSelection, action: AiActionId, doc: Document = document): PageContext {
  const headings = Array.from(doc.querySelectorAll("h1, h2, h3"))
    .map((h) => visibleText(h, 200))
    .filter(Boolean)
    .slice(0, 20);
  const ctx: PageContext = {
    title: doc.title.slice(0, 300),
    url: doc.location.href.slice(0, 2000),
    domain: domainOf(doc.location.href) ?? "",
    headings,
    around: around(sel.elements),
    author: meta(doc, 'meta[name="author"]') ?? meta(doc, 'meta[property="article:author"]'),
    published:
      meta(doc, 'meta[property="article:published_time"]') ??
      doc.querySelector("time[datetime]")?.getAttribute("datetime") ??
      undefined,
  };
  if (NEEDS_FULL_PAGE.includes(action)) ctx.fullText = visibleText(mainContent(doc), 12_000);
  return ctx;
}

export function buildSelectionPayload(sel: CircleSelection, image?: string): SelectionPayload {
  return {
    type: sel.type,
    label: sel.label,
    text: visibleTextOf(sel.elements) || sel.text,
    ...(image ? { image } : {}),
  };
}

/** The user's local time, so "Thursday" resolves to the right date. */
export function localNow(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return { iso, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
