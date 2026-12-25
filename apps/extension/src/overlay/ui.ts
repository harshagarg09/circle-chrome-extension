import { palette, type CharacterMode } from "@circle/shared/brand";
import { orbSvg } from "../character/orb-svg";
import type { Point, Rect } from "./geometry";

const HUG_PAD = 6;
const MAX_OUTLINES = 8;

/**
 * While Alt is held, the pointer becomes a small blue ring, as if about to circle something.
 * A white halo keeps it visible on blue or dark pages; the centre dot is the exact point
 * that gets clicked. Dragging switches to a crosshair, where precision matters.
 */
const RING_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#fff" stroke-width="4.5"/><circle cx="12" cy="12" r="8" fill="${palette.main}" fill-opacity=".12" stroke="${palette.main}" stroke-width="2.2"/><circle cx="12" cy="12" r="2.4" fill="#fff"/><circle cx="12" cy="12" r="1.5" fill="${palette.deep}"/></svg>`;
/** The Alt hint, with a small picture of each gesture: click a block, drag a box, draw a loop. */
const ICON = (body: string) =>
  `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#9FC0FF" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
const HINT_HTML = [
  "<b>Alt held</b>",
  `<span class="g">${ICON('<rect x="2.5" y="4" width="13" height="10" rx="2.5" stroke-dasharray="2.6 2.4"/><circle cx="9" cy="9" r="1.6" fill="#9FC0FF" stroke="none"/>')}Click a block</span>`,
  '<span class="dot">·</span>',
  `<span class="g">${ICON('<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><path d="M12.5 11.5l3 3" />')}Drag a box</span>`,
  '<span class="dot">·</span>',
  `<span class="g">${ICON('<path d="M14.6 7.2A6.2 5.6 0 1 0 13 13.2l2.3 2.1"/>')}Draw a loop</span>`,
  '<span class="dot">·</span>',
  "<span>Esc to cancel</span>",
].join("");

export const RING_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(RING_SVG)}") 12 12, default`;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.layer { position: fixed; inset: 0; pointer-events: none; font-family: "Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", sans-serif; }
.capture { position: fixed; inset: 0; pointer-events: auto; cursor: ${RING_CURSOR}; background: transparent; }
.capture[hidden] { display: none; }
.capture.drawing { cursor: crosshair; }
.hug, .outline { position: fixed; border-radius: 10px; pointer-events: none; transition: left .08s ease-out, top .08s ease-out, width .08s ease-out, height .08s ease-out; }
/* Hovering suggests a block (dashed); a chosen selection is solid (.outline). */
.hug { background: rgba(76,141,255,.05); outline: 2px dashed ${palette.main}; outline-offset: -2px; }
.outline { background: rgba(76,141,255,.06); box-shadow: inset 0 0 0 2px ${palette.main}; }
.outline.released { opacity: 0; transition: opacity .25s ease-out; }
.chip { position: fixed; display: flex; align-items: center; gap: 6px; padding: 3px 10px 3px 5px; border-radius: 999px; background: ${palette.ink}; color: #fff; font-size: 12px; font-weight: 500; line-height: 18px; white-space: nowrap; pointer-events: none; box-shadow: 0 4px 14px rgba(14,26,58,.25); }
.companion { position: fixed; width: 24px; height: 24px; pointer-events: none; animation: float 3s ease-in-out infinite; }
.rider { position: fixed; width: 26px; height: 26px; pointer-events: none; }
.selorb { position: fixed; width: 28px; height: 28px; pointer-events: none; animation: hop .6s cubic-bezier(.3,.7,.4,1) 1; }
.corner { position: fixed; right: 18px; bottom: 16px; width: 30px; height: 30px; pointer-events: none; animation: breathe 3.6s ease-in-out infinite; }
.chip .or { color: #9FB2D6; font-weight: 400; }
.hint { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); display: flex; gap: 14px; align-items: center; padding: 10px 18px; border-radius: 999px; background: ${palette.ink}; color: #E6ECF8; font-size: 13px; line-height: 18px; white-space: nowrap; pointer-events: none; box-shadow: 0 10px 30px rgba(14,26,58,.25); }
.hint b { color: #fff; font-weight: 600; }
.hint .dot { opacity: .4; }
.hint .g { display: inline-flex; align-items: center; gap: 6px; }
.hint svg { flex: none; }
.ink { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; overflow: visible; }
.ink path { fill: none; stroke: ${palette.main}; stroke-width: 4.5; stroke-linecap: round; stroke-linejoin: round; }
.box { position: fixed; border: 2px dashed ${palette.main}; border-radius: 10px; background: rgba(76,141,255,.06); pointer-events: none; }
.cardslot { position: fixed; pointer-events: auto; }
.cardwrap { width: 300px; background: #fff; border: 1px solid ${palette.line}; border-radius: 16px; box-shadow: 0 2px 4px rgba(14,26,58,.06), 0 16px 40px rgba(14,26,58,.14); padding: 12px; color: ${palette.ink}; font-size: 14px; line-height: 1.4; display: flex; flex-direction: column; gap: 8px; }
.cardwrap.result { width: 356px; padding: 16px; gap: 12px; }
.cardwrap { max-height: calc(100vh - 16px); overflow-y: auto; box-sizing: border-box; }
.chead { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #5B6478; }
.orbslot { display: inline-flex; flex: none; }
.act { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 11px; border: 1px solid ${palette.line}; background: #fff; font: inherit; font-size: 14px; color: ${palette.ink}; text-align: left; cursor: pointer; }
.act .lbl { flex: 1; }
.act:hover, .act:focus-visible { border-color: ${palette.main}; outline: none; }
.act.primary { background: ${palette.main}; border-color: ${palette.main}; color: #fff; font-weight: 600; }
.act.primary:hover { background: ${palette.deep}; }
.ic { width: 28px; height: 28px; border-radius: 8px; background: ${palette.mist}; color: ${palette.deep}; display: flex; align-items: center; justify-content: center; flex: none; }
.primary .ic { background: rgba(255,255,255,.22); color: #fff; }
kbd { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; line-height: 16px; background: #F1F4F9; border: 1px solid #E1E6EF; border-radius: 5px; padding: 0 6px; color: #5B6478; }
.primary kbd { background: rgba(255,255,255,.22); border-color: transparent; color: #fff; }
.ask { display: flex; align-items: center; gap: 8px; height: 36px; border-radius: 10px; background: #F6F8FC; padding: 0 10px; cursor: text; }
.ask input { flex: 1; min-width: 0; border: 0; background: transparent; font: inherit; font-size: 13px; color: ${palette.ink}; outline: none; }
.ask input::placeholder { color: #8A93A6; }
.morerow { display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; color: #5B6478; padding: 2px 4px; cursor: pointer; }
.morelist { display: flex; flex-direction: column; gap: 6px; }
.rhead { display: flex; align-items: center; gap: 10px; }
.titles { flex: 1; min-width: 0; }
.rtitle { font-size: 15px; font-weight: 600; }
.rsub { font-size: 12px; color: #6B7590; }
.linkb { border: 0; background: none; padding: 0; font: inherit; font-size: 12px; color: ${palette.deep}; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.linkb:disabled { color: #6B7590; text-decoration: none; cursor: default; }
.saveskill { align-self: flex-start; margin-top: 2px; }
.chain { list-style: none; margin: 0 0 8px; padding: 0 0 8px; border-bottom: 1px solid #E8EBF3; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; line-height: 1.45; color: #4A5470; }
.chain .think { font-style: italic; }
.chain .tool { background: #F4F6FB; border-radius: 8px; padding: 6px 8px; }
.chain .tool code { font: 600 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: ${palette.deep}; }
.chain .args { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; word-break: break-word; }
.chain .out { margin-top: 3px; color: #1F2A44; }
.chain .out.bad { color: #B3261E; }
.sources { display: flex; flex-direction: column; gap: 4px; }
.sources ol { margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.45; }
.sources a { color: ${palette.deep}; text-decoration: none; }
.sources a:hover { text-decoration: underline; }
.srchost { color: #6B7590; font-size: 11.5px; }
.x { border: 0; background: none; font-size: 18px; color: #8A93A6; cursor: pointer; line-height: 1; padding: 2px 4px; }
.body { font-size: 14px; line-height: 1.55; color: #24304D; max-height: 46vh; overflow: auto; }
.body p { margin: 0 0 8px; } .body p:last-child { margin-bottom: 0; }
.body ul { margin: 0; padding-left: 18px; } .body li { margin: 2px 0; }
.body.err { color: #B3261E; }
.extras:empty, .btns:empty { display: none; }
.extras { display: flex; flex-direction: column; gap: 8px; }
.btns { display: flex; gap: 8px; }
.btn { flex: 1; white-space: nowrap; height: 34px; border-radius: 9px; border: 1px solid ${palette.line}; background: #fff; font: inherit; font-size: 13px; color: ${palette.ink}; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; }
.btn.primary { background: ${palette.main}; border-color: ${palette.main}; color: #fff; font-weight: 600; }
.btn.primary kbd { background: rgba(255,255,255,.22); border-color: transparent; color: #fff; }
.chips { display: flex; gap: 6px; flex-wrap: wrap; }
.chipb { font: inherit; font-size: 12.5px; padding: 4px 11px; border-radius: 999px; background: #F1F4F9; border: 0; color: #3A4560; cursor: pointer; }
.chipb.on { background: ${palette.main}; color: #fff; font-weight: 600; }
.cursor { display: inline-block; width: 7px; height: 14px; margin-left: 2px; background: ${palette.main}; vertical-align: -2px; border-radius: 1px; animation: blink 1s steps(1) infinite; }
.preview { border-radius: 10px; background: #F7F9FD; border: 1px solid #E6ECF6; padding: 4px 8px 6px; }
.preview table { border-collapse: collapse; width: 100%; font-size: 12px; }
.preview th { color: #5B6478; font-weight: 600; text-align: left; padding: 4px 4px; }
.preview td { border-top: 1px solid #E6ECF6; padding: 4px 4px; max-width: 120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.event { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 12px; background: #F7F9FD; border: 1px solid #E6ECF6; }
.event .etitle { font-weight: 600; font-size: 15px; }
.event .erow { display: flex; gap: 8px; align-items: center; color: #24304D; font-size: 13.5px; }
.ok { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: #2E7D5B; }
.savecard { width: 320px; gap: 10px; }
.folders { display: flex; flex-direction: column; gap: 2px; max-height: 220px; overflow: auto; }
.frow { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: 0; border-radius: 9px; background: transparent; font: inherit; font-size: 14px; color: ${palette.ink}; text-align: left; cursor: pointer; }
.frow:hover { background: #F6F8FC; }
.frow.on { background: ${palette.mist}; font-weight: 600; }
.frow .fname { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.frow .fcount { font-size: 12px; color: #8A93A6; font-weight: 400; }
.frow > svg:last-child { visibility: hidden; }
.frow.on > svg:last-child { visibility: visible; }
.frow.newf { color: ${palette.deep}; }
.frow.newf input { flex: 1; min-width: 0; border: 0; background: transparent; font: inherit; font-size: 14px; color: ${palette.ink}; outline: none; }
.frow.newf input::placeholder { color: ${palette.deep}; }
.frow.newf input:disabled::placeholder { color: #8A93A6; font-size: 12.5px; }
.note { border-radius: 10px; border: 1.5px solid ${palette.line}; padding: 9px 11px; font: inherit; font-size: 13.5px; line-height: 1.45; color: #24304D; resize: none; outline: none; }
.note:focus { border-color: ${palette.main}; }
.fb { display: flex; align-items: center; gap: 4px; }
.fblabel { font-size: 12px; color: #8A93A6; flex: 1; }
.thumb { width: 28px; height: 28px; border-radius: 8px; border: 0; background: transparent; color: #8A93A6; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.thumb:hover { background: #F1F4F9; color: ${palette.ink}; }
.thumb.on { background: ${palette.mist}; color: ${palette.deep}; }
.share { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 12px; background: #F7F9FD; border: 1px solid #E6ECF6; }
.stitle { font-weight: 600; font-size: 14px; }
.sitems { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; color: #24304D; }
.sitem b { font-weight: 600; }
.snote { height: 32px; border-radius: 8px; border: 1px solid ${palette.line}; padding: 0 10px; font: inherit; font-size: 13px; outline: none; }
.snote:focus { border-color: ${palette.main}; }
.strip { position: relative; height: 140px; border-radius: 10px; background: #F7F9FD; border: 1px solid #E6ECF6; overflow: hidden; }
.strip .hour { position: absolute; left: 0; right: 0; border-top: 1px solid #E6ECF6; }
.strip .hour span { position: absolute; left: 8px; top: -8px; font-size: 10.5px; color: #8A93A6; background: #F7F9FD; padding-right: 4px; }
.strip .busy, .strip .mine { position: absolute; left: 50px; right: 10px; border-radius: 7px; font-size: 11.5px; padding: 3px 8px; box-sizing: border-box; overflow: hidden; white-space: nowrap; }
.strip .busy { background: #DDE3EC; color: #3A4560; }
.strip .mine { background: ${palette.mist}; border: 1.5px dashed ${palette.main}; color: ${palette.deep}; font-weight: 600; }
.warn { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: #A86B00; }
.listen { position: fixed; display: flex; align-items: center; gap: 14px; pointer-events: none; z-index: 3; }
.listen .rings { position: relative; width: 56px; height: 56px; flex: none; }
.listen .ring { position: absolute; inset: 0; border-radius: 50%; border: 3px solid ${palette.main}; animation: ring 1.8s ease-out infinite; }
.listen .ring.r2 { animation-delay: .9s; }
.listen .rings .orbslot { position: absolute; left: 4px; top: 4px; }
.listen .bubble { background: ${palette.ink}; color: #fff; border-radius: 16px; padding: 12px 16px; box-shadow: 0 12px 30px rgba(14,26,58,.25); display: flex; flex-direction: column; gap: 6px; max-width: 330px; min-width: 200px; }
.listen .about { font-size: 12px; color: #9FB2D8; }
.listen .said { font-size: 16px; line-height: 1.4; min-height: 22px; }
.listen .said:empty::before { content: "Ask anything about it"; color: #6F80A6; }
.listen .err { font-size: 13px; color: #FFC2D0; }
.vpill { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); display: flex; align-items: center; gap: 12px; background: ${palette.ink}; color: #E6ECF8; font-size: 13px; padding: 10px 18px; border-radius: 999px; pointer-events: none; z-index: 3; }
.vpill b { color: #fff; }
@keyframes ring { 0% { transform: scale(.95); opacity: .7; } 100% { transform: scale(1.5); opacity: 0; } }
.btn.wide { flex: none; height: 38px; border-radius: 10px; font-size: 14px; }
@keyframes blink { 50% { opacity: 0; } }
[hidden] { display: none !important; }
@keyframes float { 0%,100% { transform: translate(0,0); } 50% { transform: translate(2px,2px); } }
@keyframes breathe { 0%,100% { transform: scale(1); } 50% { transform: scale(1.05); } }
@keyframes hop { 0% { transform: translateY(0); } 40% { transform: translateY(-8px); } 100% { transform: translateY(0); } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;

function div(cls: string, parent: Node): HTMLDivElement {
  const el = document.createElement("div");
  el.className = cls;
  parent.appendChild(el);
  return el;
}

function place(el: HTMLElement, r: Rect) {
  el.style.left = `${r.x}px`;
  el.style.top = `${r.y}px`;
  el.style.width = `${r.width}px`;
  el.style.height = `${r.height}px`;
}

const padded = (r: Rect, pad = HUG_PAD): Rect => ({
  x: r.x - pad,
  y: r.y - pad,
  width: r.width + pad * 2,
  height: r.height + pad * 2,
});

/** All of Circle's on-page drawing. Lives in a closed shadow root in the top layer; never touches page layout. */
export class OverlayUI {
  readonly host: HTMLElement;
  readonly capture: HTMLDivElement;
  private readonly root: ShadowRoot;
  private readonly layer: HTMLDivElement;
  private readonly hug: HTMLDivElement;
  private readonly hugChip: HTMLDivElement;
  private readonly companion: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly corner: HTMLDivElement;
  private readonly ink: SVGSVGElement;
  private readonly inkPath: SVGPathElement;
  private readonly box: HTMLDivElement;
  private readonly rider: HTMLDivElement;
  private readonly selChip: HTMLDivElement;
  private readonly selOrb: HTMLDivElement;
  private outlines: HTMLDivElement[] = [];
  readonly cardSlot: HTMLDivElement;
  private companionMode: CharacterMode | null = null;
  private orbCount = 0;

  constructor(private readonly doc: Document) {
    this.host = doc.createElement("circle-overlay");
    this.host.setAttribute(
      "style",
      "all:initial;position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;z-index:2147483647;display:block;",
    );
    // Closed, so pages can't reach in. Annotated test pages (html[data-circle-test]) get an open
    // root so browser tests can press Circle's buttons; real sites never carry that attribute.
    this.root = this.host.attachShadow({ mode: doc.documentElement.hasAttribute("data-circle-test") ? "open" : "closed" });
    const style = doc.createElement("style");
    style.textContent = CSS;
    this.root.appendChild(style);

    this.layer = div("layer", this.root);
    this.capture = div("capture", this.layer);
    this.capture.hidden = true;
    this.hug = div("hug", this.layer);
    this.hugChip = div("chip", this.layer);
    this.box = div("box", this.layer);
    this.ink = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.ink.setAttribute("class", "ink");
    this.inkPath = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    this.ink.appendChild(this.inkPath);
    this.layer.appendChild(this.ink);
    this.rider = div("rider", this.layer);
    this.selChip = div("chip", this.layer);
    this.selOrb = div("selorb", this.layer);
    this.cardSlot = div("cardslot", this.layer);
    this.cardSlot.hidden = true;
    this.companion = div("companion", this.layer);
    this.corner = div("corner", this.layer);
    this.hint = div("hint", this.layer);
    this.hint.innerHTML = HINT_HTML;
    for (const el of [this.hug, this.hugChip, this.box, this.rider, this.selChip, this.selOrb, this.companion, this.corner, this.hint]) {
      el.hidden = true;
    }
    this.ink.style.display = "none";
  }

  orbHtml(size: number, mode: CharacterMode) {
    return this.orb(size, mode);
  }

  private orb(size: number, mode: CharacterMode) {
    return orbSvg({ size, mode, id: `ov${++this.orbCount}` });
  }

  private listenEl: HTMLDivElement | null = null;
  private pillEl: HTMLDivElement | null = null;

  /** "Listening · about this paragraph", beside the block being pointed at, while Alt is held. */
  showListening(anchor: Rect, about: string, said: string, error?: string) {
    const doc = this.host.ownerDocument;
    if (!this.listenEl) {
      const l = doc.createElement("div");
      l.className = "listen";
      l.innerHTML = `<div class="rings"><div class="ring"></div><div class="ring r2"></div><span class="orbslot">${this.orbHtml(48, "listening")}</span></div><div class="bubble"><div class="about"></div><div class="said"></div><div class="err" hidden></div></div>`;
      const p = doc.createElement("div");
      p.className = "vpill";
      p.innerHTML = "<b>Alt held</b><span>Release to ask</span><span style=\"opacity:.4\">·</span><span>Esc to cancel</span>";
      this.layer.append(l, p);
      this.listenEl = l;
      this.pillEl = p;
    }
    const l = this.listenEl;
    l.querySelector(".about")!.textContent = `Listening · about this ${about.toLowerCase()}`;
    l.querySelector(".said")!.textContent = said;
    const err = l.querySelector<HTMLElement>(".err")!;
    err.hidden = !error;
    err.textContent = error ?? "";
    const vw = doc.defaultView?.innerWidth ?? 1280;
    const vh = doc.defaultView?.innerHeight ?? 800;
    const left = Math.min(Math.max(12, anchor.x + anchor.width / 2 - 180), vw - 420);
    const top = anchor.y + anchor.height + 16 + 90 < vh ? anchor.y + anchor.height + 16 : Math.max(12, anchor.y - 106);
    l.style.left = `${left}px`;
    l.style.top = `${top}px`;
  }

  hideListening() {
    this.listenEl?.remove();
    this.pillEl?.remove();
    this.listenEl = null;
    this.pillEl = null;
  }

  /** The focused element inside Circle's shadow root, if any. */
  focusedInside(): Element | null {
    return this.root.activeElement;
  }

  /** Hide or show everything Circle draws (used while taking a screenshot of the page). */
  setVisible(on: boolean) {
    this.layer.style.visibility = on ? "" : "hidden";
  }

  mount() {
    if (this.host.isConnected) return;
    this.doc.documentElement.appendChild(this.host);
    // The top layer keeps Circle above any page z-index without changing page layout.
    try {
      this.host.setAttribute("popover", "manual");
      (this.host as HTMLElement & { showPopover?: () => void }).showPopover?.();
    } catch {
      // Older browsers: the fixed, max z-index host is enough.
    }
  }

  unmount() {
    this.host.remove();
  }

  setCapturing(on: boolean) {
    this.capture.hidden = !on;
    if (!on) this.capture.classList.remove("drawing");
  }

  setDrawing(on: boolean) {
    this.capture.classList.toggle("drawing", on);
  }

  showHint(on: boolean) {
    this.hint.hidden = !on;
  }

  showCorner(on: boolean, mode: CharacterMode = "rest") {
    this.corner.hidden = !on;
    if (on) this.corner.innerHTML = this.orb(30, mode);
  }

  moveCompanion(p: Point | null, mode: CharacterMode = "curious") {
    if (!p) {
      this.companion.hidden = true;
      this.companionMode = null;
      return;
    }
    this.companion.hidden = false;
    if (mode !== this.companionMode) {
      this.companion.innerHTML = this.orb(24, mode);
      this.companionMode = mode;
    }
    this.companion.style.left = `${p.x + 16}px`;
    this.companion.style.top = `${p.y + 18}px`;
  }

  setHug(r: Rect | null, label = "") {
    if (!r) {
      this.hug.hidden = true;
      this.hugChip.hidden = true;
      return;
    }
    const pr = padded(r);
    this.hug.hidden = false;
    place(this.hug, pr);
    // Say that this is only a suggestion: dragging draws a box or loop instead.
    this.placeChip(this.hugChip, pr, label, "click, or drag to draw your own");
  }

  private placeChip(chip: HTMLDivElement, around: Rect, label: string, aside?: string) {
    chip.hidden = false;
    chip.innerHTML = `${this.orb(16, "rest")}<span></span>${aside ? '<span class="or"></span>' : ""}`;
    const spans = chip.querySelectorAll("span");
    spans[0]!.textContent = label;
    if (aside) spans[1]!.textContent = aside;
    // Above the block when there is room, otherwise just inside its top edge; never off the right edge.
    const top = around.y - 28 >= 4 ? around.y - 28 : around.y + 6;
    const vw = this.doc.defaultView?.innerWidth ?? 1e6;
    chip.style.left = `${Math.max(4, Math.min(around.x, vw - chip.offsetWidth - 4))}px`;
    chip.style.top = `${top}px`;
  }

  /** Live ink stroke while drawing a loop. */
  setStroke(points: readonly Point[] | null) {
    if (!points || points.length < 2) {
      this.ink.style.display = "none";
      this.rider.hidden = true;
      return;
    }
    this.ink.style.display = "block";
    this.inkPath.setAttribute("d", points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(""));
    const last = points[points.length - 1]!;
    this.rider.hidden = false;
    if (!this.rider.innerHTML) this.rider.innerHTML = this.orb(26, "selecting");
    this.rider.style.left = `${last.x - 13}px`;
    this.rider.style.top = `${last.y - 13}px`;
  }

  /** Live rectangle while dragging a box. */
  setBox(r: Rect | null) {
    this.box.hidden = !r;
    if (r) place(this.box, r);
  }

  showSelection(rects: readonly Rect[], union: Rect, label: string) {
    for (const o of this.outlines) o.remove();
    this.outlines = [];
    const shown = rects.length > MAX_OUTLINES ? [union] : rects;
    for (const r of shown) {
      const o = div("outline", this.layer);
      place(o, padded(r));
      this.outlines.push(o);
    }
    const pu = padded(union);
    this.placeChip(this.selChip, pu, label);
    this.selOrb.hidden = false;
    this.selOrb.innerHTML = this.orb(28, "done");
    this.selOrb.style.left = `${pu.x + pu.width - 14}px`;
    this.selOrb.style.top = `${pu.y - 14}px`;
  }

  /** Reposition selection outlines after a scroll, without replaying animations. */
  moveSelection(rects: readonly Rect[], union: Rect) {
    const shown = rects.length > MAX_OUTLINES ? [union] : rects;
    shown.forEach((r, i) => {
      const o = this.outlines[i];
      if (o) place(o, padded(r));
    });
    const pu = padded(union);
    const top = pu.y - 28 >= 4 ? pu.y - 28 : pu.y + 6;
    this.selChip.style.left = `${Math.max(4, pu.x)}px`;
    this.selChip.style.top = `${top}px`;
    this.selOrb.style.left = `${pu.x + pu.width - 14}px`;
    this.selOrb.style.top = `${pu.y - 14}px`;
  }

  /** Show a card beside the selection: right if there is room, else left, else below. Never covers it. */
  showCard(card: HTMLElement, anchor: Rect) {
    this.cardSlot.replaceChildren(card);
    this.cardSlot.hidden = false;
    this.placeCard(anchor);
  }

  private cardAnchor: Rect | null = null;
  private cardResize: ResizeObserver | null = null;

  placeCard(anchor: Rect) {
    this.cardAnchor = anchor;
    if (!this.cardResize && typeof ResizeObserver !== "undefined") {
      // Cards grow (a share panel, a day view): keep them on screen as they do.
      this.cardResize = new ResizeObserver(() => this.cardAnchor && !this.cardSlot.hidden && this.placeCard(this.cardAnchor));
      this.cardResize.observe(this.cardSlot);
    }
    if (this.cardSlot.hidden) return;
    const view = this.doc.defaultView!;
    const vw = view.innerWidth;
    const vh = view.innerHeight;
    const w = this.cardSlot.offsetWidth || 300;
    const h = this.cardSlot.offsetHeight || 260;
    const gap = 16;
    let x: number;
    let y = anchor.y;
    if (anchor.x + anchor.width + gap + w <= vw - 8) x = anchor.x + anchor.width + gap;
    else if (anchor.x - gap - w >= 8) x = anchor.x - gap - w;
    else {
      x = Math.min(Math.max(8, anchor.x), vw - w - 8);
      y = anchor.y + anchor.height + gap;
      if (y + h > vh - 8) y = Math.max(8, anchor.y - gap - h);
    }
    y = Math.min(Math.max(8, y), Math.max(8, vh - h - 8));
    this.cardSlot.style.left = `${Math.round(x)}px`;
    this.cardSlot.style.top = `${Math.round(y)}px`;
  }

  hideCard() {
    this.cardSlot.replaceChildren();
    this.cardSlot.hidden = true;
  }

  /**
   * Once an action is chosen the outline fades away: the answer card is what matters now.
   * The selection itself stays, for follow-up questions and Save.
   */
  releaseSelection() {
    for (const o of this.outlines) o.classList.add("released");
    this.selChip.hidden = true;
    this.selOrb.hidden = true;
  }

  clearSelection() {
    for (const o of this.outlines) o.remove();
    this.outlines = [];
    this.selChip.hidden = true;
    this.selOrb.hidden = true;
  }

  /** A short "oops" when a gesture caught nothing. */
  flashOops(at: Point) {
    this.selOrb.hidden = false;
    this.selOrb.innerHTML = this.orb(28, "oops");
    this.selOrb.style.left = `${at.x - 14}px`;
    this.selOrb.style.top = `${at.y - 14}px`;
    setTimeout(() => {
      if (!this.outlines.length) this.selOrb.hidden = true;
    }, 900);
  }
}
