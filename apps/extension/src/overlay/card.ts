import type { ActionId } from "@circle/shared/actions";

/** A row in the action card: a built-in action, or a community skill ("skill:<id>"). */
export interface CardAction {
  id: string;
  label: string;
  /** Shown on hover: who wrote a community skill. */
  hint?: string;
}

/** DOM builders for the action card and the result card. No innerHTML with page or model text. */

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS: Record<ActionId | "search" | "check" | "folder" | "plus" | "up" | "down" | "pin" | "skill", string> = {
  summarize: "M3 4h10M3 8h10M3 12h6",
  explain: "M8 2.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11M8 7.5v3.5M8 5h.01",
  ask: "M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9M10.5 10.5L14 14",
  "draft-reply": "M6 4L2 8l4 4M2 8h8a4 4 0 0 1 4 4",
  "add-to-calendar": "M4.5 3.5h7a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2M2.5 7h11M5.5 2v3M10.5 2v3",
  "copy-table": "M6.5 5h5.5a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 12V6.5A1.5 1.5 0 0 1 6.5 5M3 10.5V3.5A1 1 0 0 1 4 2.5h6.5",
  save: "M4 2.5h8a1 1 0 0 1 1 1V14l-5-3-5 3V3.5a1 1 0 0 1 1-1z",
  search: "M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9M10.5 10.5L14 14",
  check: "M3 8.5l3 3 7-7",
  folder: "M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z",
  plus: "M8 3v10M3 8h10",
  up: "M5 7v6.5H3V7zM5 7l2.5-4.5c.9 0 1.5.7 1.3 1.6L8.3 6.5h3.9c.9 0 1.6.9 1.4 1.8l-1 4.2c-.2.6-.7 1-1.3 1H5",
  down: "M5 9V2.5H3V9zM5 9l2.5 4.5c.9 0 1.5-.7 1.3-1.6l-.5-2.4h3.9c.9 0 1.6-.9 1.4-1.8l-1-4.2c-.2-.6-.7-1-1.3-1H5",
  pin: "M8 14s5-4.5 5-8.5a5 5 0 0 0-10 0C3 9.5 8 14 8 14zM8 3.7a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 0 1 0-3.6",
  skill: "M8 2l1.6 3.9L13.5 7l-3.9 1.6L8 12.5L6.4 8.6L2.5 7l3.9-1.1zM12.5 11.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z",
};
const iconFor = (id: string) => (id.startsWith("skill:") ? "skill" : (id as keyof typeof ICON_PATHS));

export function icon(doc: Document, name: keyof typeof ICON_PATHS, color = "currentColor"): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICON_PATHS[name]);
  svg.appendChild(path);
  return svg;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls = "", text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const kbd = (doc: Document, k: string) => el(doc, "kbd", "", k);

/** Orb markup comes from our own generator (constants only), so innerHTML is safe for it. */
function orbSlot(doc: Document, orbHtml: string, cls = "orbslot"): HTMLSpanElement {
  const s = el(doc, "span", cls);
  s.innerHTML = orbHtml;
  return s;
}

export interface ActionCardParts {
  root: HTMLDivElement;
  rows: HTMLButtonElement[];
  moreRows: HTMLButtonElement[];
  input: HTMLInputElement;
  toggleMore(open?: boolean): boolean;
}

export function actionCard(
  doc: Document,
  opts: { label: string; ready: readonly CardAction[]; more: readonly CardAction[]; orbHtml: string },
): ActionCardParts {
  const root = el(doc, "div", "cardwrap");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Circle actions");

  const head = el(doc, "div", "chead");
  head.append(orbSlot(doc, opts.orbHtml), el(doc, "span", "", opts.label));
  root.appendChild(head);

  const row = (a: CardAction, key: string | null, primary: boolean) => {
    const b = el(doc, "button", primary ? "act primary" : "act");
    b.type = "button";
    if (a.hint) b.title = a.hint;
    const ic = el(doc, "span", "ic");
    ic.appendChild(icon(doc, iconFor(a.id)));
    b.append(ic, el(doc, "span", "lbl", a.label));
    if (primary) b.appendChild(kbd(doc, "Enter"));
    if (key) b.appendChild(kbd(doc, key));
    b.dataset.action = a.id;
    return b;
  };

  const rows = opts.ready.map((a, i) => row(a, String(i + 1), i === 0));
  root.append(...rows);

  const ask = el(doc, "label", "ask");
  ask.appendChild(icon(doc, "search", "#8A93A6"));
  const input = el(doc, "input");
  input.type = "text";
  input.placeholder = "Or type to ask anything";
  input.setAttribute("aria-label", "Ask anything about this");
  ask.appendChild(input);
  root.appendChild(ask);

  const moreList = el(doc, "div", "morelist");
  moreList.hidden = true;
  const moreRows = opts.more.map((a) => row(a, null, false));
  moreList.append(...moreRows);
  const moreRow = el(doc, "div", "morerow");
  moreRow.append(el(doc, "span", "", "More actions"), kbd(doc, "Tab"));
  if (opts.more.length) root.append(moreRow, moreList);

  const toggleMore = (open = moreList.hidden) => {
    moreList.hidden = !open;
    return open;
  };
  moreRow.addEventListener("click", () => toggleMore());
  return { root, rows, moreRows, input, toggleMore };
}

export interface ResultCardParts {
  root: HTMLDivElement;
  orb: HTMLSpanElement;
  title: HTMLDivElement;
  body: HTMLDivElement;
  extras: HTMLDivElement;
  buttons: HTMLDivElement;
  input: HTMLInputElement;
  close: HTMLButtonElement;
}

export function resultCard(doc: Document, opts: { title: string; sub: string; orbHtml: string }): ResultCardParts {
  const root = el(doc, "div", "cardwrap result");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", opts.title);

  const head = el(doc, "div", "rhead");
  const orb = orbSlot(doc, opts.orbHtml);
  const titles = el(doc, "div", "titles");
  const title = el(doc, "div", "rtitle", opts.title);
  titles.append(title, el(doc, "div", "rsub", opts.sub));
  const close = el(doc, "button", "x", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  head.append(orb, titles, close);

  const body = el(doc, "div", "body");
  body.setAttribute("aria-live", "polite");
  const extras = el(doc, "div", "extras");
  const buttons = el(doc, "div", "btns");
  const ask = el(doc, "label", "ask");
  const input = el(doc, "input");
  input.type = "text";
  input.placeholder = "Ask a follow-up";
  input.setAttribute("aria-label", "Ask a follow-up question");
  ask.appendChild(input);
  root.append(head, body, extras, buttons, ask);
  return { root, orb, title, body, extras, buttons, input, close };
}

export function button(doc: Document, label: string, opts: { primary?: boolean; key?: string } = {}): HTMLButtonElement {
  const b = el(doc, "button", opts.primary ? "btn primary" : "btn", label);
  b.type = "button";
  if (opts.key) b.appendChild(kbd(doc, opts.key));
  return b;
}

export function chips(doc: Document, items: readonly { id: string; label: string }[], on: string, pick: (id: string) => void) {
  const wrap = el(doc, "div", "chips");
  for (const it of items) {
    const c = el(doc, "button", it.id === on ? "chipb on" : "chipb", it.label);
    c.type = "button";
    c.addEventListener("click", () => {
      for (const o of Array.from(wrap.children)) o.classList.remove("on");
      c.classList.add("on");
      pick(it.id);
    });
    wrap.appendChild(c);
  }
  return wrap;
}

/** Tiny, safe Markdown: paragraphs, "- " bullets, **bold**. Builds nodes; never parses HTML. */
export function renderText(doc: Document, text: string, streaming = false): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const inline = (parent: HTMLElement, line: string) => {
    line.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
      if (/^\*\*[^*]+\*\*$/.test(part)) parent.appendChild(el(doc, "strong", "", part.slice(2, -2)));
      else if (part.startsWith("In short:")) {
        parent.appendChild(el(doc, "strong", "", "In short:"));
        parent.appendChild(doc.createTextNode(part.slice(9)));
      } else if (part) parent.appendChild(doc.createTextNode(part));
    });
  };
  let list: HTMLUListElement | null = null;
  let para: HTMLParagraphElement | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    if (/^\s*[-*•]\s+/.test(line)) {
      para = null;
      list ??= frag.appendChild(el(doc, "ul"));
      const li = el(doc, "li");
      inline(li, line.replace(/^\s*[-*•]\s+/, ""));
      list.appendChild(li);
    } else if (line.trim() === "") {
      list = null;
      para = null;
    } else {
      list = null;
      if (para) para.appendChild(el(doc, "br"));
      else para = frag.appendChild(el(doc, "p"));
      inline(para, line);
    }
  }
  if (streaming) {
    const target = (frag.lastChild as HTMLElement | null) ?? frag.appendChild(el(doc, "p"));
    (target.lastChild?.nodeName === "LI" ? (target.lastChild as HTMLElement) : target).appendChild(el(doc, "span", "cursor"));
  }
  return frag;
}

export function previewTable(doc: Document, columns: string[], rows: string[][], maxRows = 4, maxCols = 3): HTMLDivElement {
  const wrap = el(doc, "div", "preview");
  const table = el(doc, "table");
  const tr = el(doc, "tr");
  columns.slice(0, maxCols).forEach((c) => tr.appendChild(el(doc, "th", "", c)));
  table.appendChild(tr);
  rows.slice(0, maxRows).forEach((r) => {
    const row = el(doc, "tr");
    r.slice(0, maxCols).forEach((c) => row.appendChild(el(doc, "td", "", c)));
    table.appendChild(row);
  });
  wrap.appendChild(table);
  const moreRows = rows.length - maxRows;
  const moreCols = columns.length - maxCols;
  if (moreRows > 0 || moreCols > 0) {
    const parts = [moreRows > 0 ? `${moreRows} more rows` : "", moreCols > 0 ? `${moreCols} more columns` : ""].filter(Boolean);
    wrap.appendChild(el(doc, "div", "rsub", `+ ${parts.join(", ")}`));
  }
  return wrap;
}


// ---------- Save to folder ----------

export interface SaveFolder {
  id: string;
  name: string;
  count: number;
}

export interface SaveCardParts {
  root: HTMLDivElement;
  orb: HTMLSpanElement;
  rows: HTMLButtonElement[];
  newRow: HTMLButtonElement;
  newInput: HTMLInputElement;
  note: HTMLTextAreaElement;
  cite: HTMLDivElement;
  error: HTMLDivElement;
  save: HTMLButtonElement;
  close: HTMLButtonElement;
  /** Highlight folder i (-1 for "New folder"). */
  select(i: number): void;
  selected(): number;
}

/** The "Save to folder" card: pick a folder, add a note, Enter to save. */
export function saveCard(
  doc: Document,
  opts: { folders: SaveFolder[]; selectedId: string | null; canAddFolder: boolean; limitNote: string; citeLine: string; orbHtml: string },
): SaveCardParts {
  const root = el(doc, "div", "cardwrap result savecard");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Save to folder");

  const head = el(doc, "div", "rhead");
  const orb = orbSlot(doc, opts.orbHtml);
  const title = el(doc, "div", "rtitle", "Save to folder");
  const close = el(doc, "button", "x", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  head.append(orb, el(doc, "div", "titles"), close);
  head.querySelector(".titles")!.append(title);

  const list = el(doc, "div", "folders");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Folders");
  const rows = opts.folders.map((f) => {
    const b = el(doc, "button", "frow");
    b.type = "button";
    b.setAttribute("role", "option");
    b.dataset.folder = f.id;
    b.append(icon(doc, "folder", "#1F55C9"), el(doc, "span", "fname", f.name), el(doc, "span", "fcount", String(f.count)), icon(doc, "check", "#1F55C9"));
    list.append(b);
    return b;
  });

  const newRow = el(doc, "button", "frow newf");
  newRow.type = "button";
  newRow.setAttribute("role", "option");
  const newInput = el(doc, "input");
  newInput.type = "text";
  newInput.placeholder = opts.canAddFolder ? "New folder" : opts.limitNote;
  newInput.maxLength = 60;
  newInput.disabled = !opts.canAddFolder;
  newInput.setAttribute("aria-label", "New folder name");
  newRow.append(icon(doc, "plus", "#1F55C9"), newInput);
  list.append(newRow);

  const note = el(doc, "textarea", "note");
  note.rows = 2;
  note.maxLength = 2000;
  note.placeholder = "Add a note (optional)";
  note.setAttribute("aria-label", "Note");

  const cite = el(doc, "div", "ok");
  cite.append(icon(doc, "check", "#2E9D6A"), doc.createTextNode(opts.citeLine));
  const error = el(doc, "div", "body err");
  error.hidden = true;

  const save = button(doc, "Save", { primary: true, key: "Enter" });
  save.classList.add("wide");
  root.append(head, list, note, cite, error, save);

  let current = Math.max(0, opts.folders.findIndex((f) => f.id === opts.selectedId));
  if (!opts.folders.length) current = -1;
  const select = (i: number) => {
    current = i;
    rows.forEach((r, j) => {
      r.classList.toggle("on", j === i);
      r.setAttribute("aria-selected", String(j === i));
    });
    newRow.classList.toggle("on", i === -1);
    if (i === -1 && opts.canAddFolder) newInput.focus();
  };
  rows.forEach((r, i) => r.addEventListener("click", () => select(i)));
  newRow.addEventListener("click", () => select(-1));
  select(current);
  return { root, orb, rows, newRow, newInput, note, cite, error, save, close, select, selected: () => current };
}


// ---------- feedback ----------

/** Thumbs up / down under an answer. */
export function feedbackRow(doc: Document, onVote: (up: boolean) => void): HTMLDivElement {
  const row = el(doc, "div", "fb");
  row.append(el(doc, "span", "fblabel", "Was this right?"));
  for (const up of [true, false]) {
    const b = el(doc, "button", "thumb");
    b.type = "button";
    b.setAttribute("aria-label", up ? "Yes, this was right" : "No, this wasn't right");
    b.append(icon(doc, up ? "up" : "down"));
    b.addEventListener("click", () => {
      row.querySelectorAll(".thumb").forEach((t) => t.classList.remove("on"));
      b.classList.add("on");
      onVote(up);
    });
    row.append(b);
  }
  return row;
}

export interface SharePanelParts {
  root: HTMLDivElement;
  note: HTMLInputElement;
  share: HTMLButtonElement;
  skip: HTMLButtonElement;
}

/** "Share this example?" shows exactly what would be sent, before anything is sent. */
export function sharePanel(doc: Document, preview: { selection: string; answer: string }): SharePanelParts {
  const root = el(doc, "div", "share");
  root.append(
    el(doc, "div", "stitle", "Share this example?"),
    el(doc, "div", "rsub", "It helps fix answers like this one. This is exactly what's sent, once, and deleted after 90 days:"),
  );
  const list = el(doc, "div", "sitems");
  const item = (label: string, text: string) => {
    const d = el(doc, "div", "sitem");
    d.append(el(doc, "b", "", label), el(doc, "span", "", text.length > 160 ? `${text.slice(0, 160)}…` : text));
    return d;
  };
  list.append(item("What you circled: ", preview.selection), item("My answer: ", preview.answer), item("The site: ", "its domain only"));
  const note = el(doc, "input", "snote");
  note.type = "text";
  note.maxLength = 1000;
  note.placeholder = "What was wrong? (optional)";
  note.setAttribute("aria-label", "What was wrong");
  const btns = el(doc, "div", "btns");
  const share = button(doc, "Share", { primary: true });
  const skip = button(doc, "No thanks");
  btns.append(share, skip);
  root.append(list, note, btns);
  return { root, note, share, skip };
}

// ---------- calendar ----------

const fmtTime = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * A small day view around the event: busy times in grey, the new event dashed blue.
 * Busy blocks show no titles (Circle only asks the calendar when you're busy).
 */
export function dayStrip(doc: Document, window: { start: Date; end: Date }, event: { start: Date; end: Date }, busy: { start: Date; end: Date }[]): HTMLDivElement {
  const root = el(doc, "div", "strip");
  const span = window.end.getTime() - window.start.getTime();
  const pct = (d: Date) => Math.max(0, Math.min(100, ((d.getTime() - window.start.getTime()) / span) * 100));
  for (let t = new Date(window.start); t <= window.end; t = new Date(t.getTime() + 3600_000)) {
    const line = el(doc, "div", "hour");
    line.style.top = `${pct(t)}%`;
    line.append(el(doc, "span", "", t.toLocaleTimeString(undefined, { hour: "numeric" })));
    root.append(line);
  }
  const block = (cls: string, a: Date, b: Date, label: string) => {
    const d = el(doc, "div", cls, label);
    d.style.top = `${pct(a)}%`;
    d.style.height = `${Math.max(8, pct(b) - pct(a))}%`;
    root.append(d);
  };
  for (const b of busy) block("busy", b.start, b.end, `Busy · ${fmtTime(b.start)} to ${fmtTime(b.end)}`);
  block("mine", event.start, event.end, `New · ${fmtTime(event.start)} to ${fmtTime(event.end)}`);
  return root;
}
