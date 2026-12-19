import type { SelectionMethod } from "@circle/shared/actions";
import { blocksInBox, blocksInLoop } from "./collect";
import { detect, detectOne, isEmailHost } from "./detect";
import { boxFromDrag, classifyGesture, dist, DRAG_THRESHOLD_PX, unionOf, type Point, type Rect } from "./geometry";
import { snapTarget } from "./snap";
import type { ActivateOptions, CircleOverlayApi, CircleSelection } from "./types";
import { OverlayUI } from "./ui";

const MAX_TEXT = 20_000;

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};

/**
 * The selection state machine.
 *   idle ──Alt──▶ active (hover hugs blocks) ──click / box / loop──▶ selected
 *   Releasing Alt ends "active"; a selection stays until Esc or a click elsewhere.
 */
export class Controller implements CircleOverlayApi {
  readonly ui: OverlayUI;
  private active = false;
  private sticky = false;
  private hugged: Element | null = null;
  private selection: CircleSelection | null = null;
  private points: Point[] = [];
  private pointerDown = false;
  private dragging = false;
  private pointer: Point | null = null;
  private frame = 0;
  private readonly listeners = new Set<(s: CircleSelection | null) => void>();
  private readonly activeListeners = new Set<(active: boolean) => void>();
  /** When the current Alt hold began (for timing stats). */
  activatedAt = 0;
  readonly testMode: boolean;
  readonly hostname: string;
  /** Set by the overlay entry: false once the extension was reloaded or updated. */
  alive: () => boolean = () => true;

  constructor(private readonly doc: Document) {
    this.ui = new OverlayUI(doc);
    this.testMode = doc.documentElement.hasAttribute("data-circle-test");
    // Test pages may imitate another host (Chrome forces HTTPS on some, like mail.google.com).
    this.hostname = (this.testMode && doc.documentElement.getAttribute("data-circle-test")) || doc.location?.hostname || "";
    const cap = this.ui.capture;
    cap.addEventListener("pointermove", this.onMove);
    cap.addEventListener("pointerdown", this.onDown);
    cap.addEventListener("pointerup", this.onUp);
    cap.addEventListener("contextmenu", (e) => e.preventDefault());
    const win = doc.defaultView!;
    win.addEventListener("keydown", this.onKey, true);
    // Remember where the pointer is even while Circle rests, so holding Alt over something
    // without moving the mouse still hugs it (and voice can ask about it).
    win.addEventListener(
      "pointermove",
      (e) => {
        if (!this.active) this.pointer = { x: e.clientX, y: e.clientY };
      },
      { passive: true, capture: true },
    );
    win.addEventListener("scroll", this.schedule, { passive: true, capture: true });
    win.addEventListener("resize", this.schedule, { passive: true });
    // A click on the page (without Alt) dismisses a finished selection.
    doc.addEventListener(
      "pointerdown",
      (e) => {
        if (!this.active && this.selection && e.target !== this.ui.host) this.clear();
      },
      true,
    );
  }

  // ---- public API (used by the loader and, in phase 2, by the action card) ----

  activate(opts: ActivateOptions) {
    this.sticky = opts.source === "menu";
    if (this.active) return;
    this.active = true;
    this.activatedAt = performance.now();
    if (opts.point && !this.pointer) this.pointer = opts.point;
    this.ui.mount();
    this.ui.setCapturing(true);
    this.ui.showHint(true);
    this.ui.showCorner(true, "curious");
    this.mark("state", "active");
    if (this.pointer) this.schedule();
    for (const l of this.activeListeners) l(true);
  }

  deactivate() {
    if (!this.active || this.sticky) return;
    // Releasing Alt mid-gesture finishes the gesture rather than losing it.
    if (this.pointerDown && this.dragging) this.finishGesture();
    this.endActive();
  }

  clear() {
    this.selection = null;
    this.ui.clearSelection();
    this.unmarkAll("data-circle-selected");
    this.mark("state", this.active ? "active" : "idle");
    this.mark("type", null);
    this.mark("method", null);
    this.mark("label", null);
    if (!this.active) {
      this.ui.showCorner(false);
      this.ui.unmount();
    }
    this.emit();
  }

  getSelection() {
    return this.selection;
  }

  /**
   * The hover highlight. On mail sites it stays hidden: inboxes are dense and built from
   * layout tables, so a box chasing the pointer is more noise than help. Click, box and loop
   * still pick the same blocks, and the selection is outlined once made.
   */
  private drawHug(rect: Parameters<OverlayUI["setHug"]>[0], label: string) {
    if (isEmailHost(this.hostname)) return this.ui.setHug(null);
    this.ui.setHug(rect, label);
  }

  /** The block under the pointer while Alt is held (voice asks about it). */
  hoveredElement(): Element | null {
    return this.hugged;
  }

  /** True while the pointer is pressed (a click, box or loop in progress). */
  gestureInProgress(): boolean {
    return this.pointerDown;
  }

  isActive(): boolean {
    return this.active;
  }

  /** Select a block chosen by voice: the one being pointed at when Alt is released. */
  selectByVoice(el: Element) {
    if (!el.isConnected) return;
    this.ui.mount();
    this.select([el], "voice");
    this.ui.showCorner(true, "rest");
    this.mark("state", "selected");
  }

  /** Called with true when Alt wakes Circle and false when it rests. */
  onActiveChange(listener: (active: boolean) => void) {
    this.activeListeners.add(listener);
    return () => this.activeListeners.delete(listener);
  }

  onSelection(listener: (s: CircleSelection | null) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---- internals ----

  private endActive() {
    // Listeners run first, while the hovered block is still known.
    for (const l of this.activeListeners) l(false);
    this.active = false;
    this.sticky = false;
    this.pointerDown = false;
    this.dragging = false;
    this.points = [];
    this.setHug(null);
    this.ui.setCapturing(false);
    this.ui.showHint(false);
    this.ui.moveCompanion(null);
    this.ui.setStroke(null);
    this.ui.setBox(null);
    if (this.selection) {
      this.ui.showCorner(true, "rest");
      this.mark("state", "selected");
    } else {
      this.ui.showCorner(false);
      this.ui.unmount();
      this.mark("state", "idle");
    }
  }

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && (this.active || this.selection)) {
      e.stopPropagation();
      this.sticky = false;
      if (this.active) this.endActive();
      this.clear();
    }
  };

  private readonly onMove = (e: PointerEvent) => {
    const p = { x: e.clientX, y: e.clientY };
    this.pointer = p;
    if (this.pointerDown) {
      this.points.push(p);
      if (!this.dragging && dist(this.points[0]!, p) > DRAG_THRESHOLD_PX) {
        this.dragging = true;
        this.setHug(null);
        this.ui.setDrawing(true);
      }
      if (this.dragging) this.previewGesture();
      this.ui.moveCompanion(this.dragging ? null : p, "selecting");
      return;
    }
    this.ui.moveCompanion(p, this.hugged ? "curious" : "rest");
    this.schedule();
  };

  private readonly onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    this.pointerDown = true;
    this.dragging = false;
    this.points = [{ x: e.clientX, y: e.clientY }];
    try {
      this.ui.capture.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events in tests */
    }
  };

  private readonly onUp = (e: PointerEvent) => {
    if (!this.pointerDown) return;
    e.preventDefault();
    if (this.dragging) {
      this.points.push({ x: e.clientX, y: e.clientY });
      this.finishGesture();
    } else if (this.hugged) {
      this.select([this.hugged], "click");
    }
    this.pointerDown = false;
    this.dragging = false;
    this.points = [];
    this.ui.setDrawing(false);
  };

  private previewGesture() {
    const pts = this.points;
    const kind = classifyGesture(pts);
    if (kind === "loop") {
      this.ui.setBox(null);
      this.ui.setStroke(pts);
    } else {
      this.ui.setStroke(null);
      this.ui.setBox(boxFromDrag(pts[0]!, pts[pts.length - 1]!));
    }
  }

  private finishGesture() {
    const pts = this.points;
    this.ui.setStroke(null);
    this.ui.setBox(null);
    if (pts.length < 2) return;
    const kind = classifyGesture(pts);
    const els =
      kind === "box"
        ? blocksInBox(this.doc, boxFromDrag(pts[0]!, pts[pts.length - 1]!), this.ui.host)
        : blocksInLoop(this.doc, pts, this.ui.host);
    if (els.length === 0) {
      this.ui.flashOops(pts[pts.length - 1]!);
      return;
    }
    this.select(els, kind);
  }

  private select(elements: Element[], method: SelectionMethod) {
    this.unmarkAll("data-circle-selected");
    const rects = elements.map(rectOf);
    const union = unionOf(rects)!;
    const { type, label } = detect(elements, this.hostname);
    const text = elements
      .map((el) => ((el as HTMLElement).innerText ?? el.textContent ?? "").trim())
      .filter(Boolean)
      .join("\n\n")
      .slice(0, MAX_TEXT);
    this.selection = { method, type, label, elements, rect: union, text };
    this.setHug(null);
    this.ui.showSelection(rects, union, label);
    if (this.testMode) for (const el of elements) el.setAttribute("data-circle-selected", "");
    this.mark("type", type);
    this.mark("method", method);
    this.mark("label", label);
    this.mark("count", String(elements.length));
    this.emit();
    if (this.sticky) {
      this.sticky = false;
      this.endActive();
    }
  }

  private setHug(el: Element | null) {
    if (this.testMode && this.hugged && this.hugged !== el) this.hugged.removeAttribute("data-circle-hug");
    this.hugged = el;
    if (!el) {
      this.ui.setHug(null);
      return;
    }
    const found = detectOne(el, this.hostname);
    if (this.testMode) el.setAttribute("data-circle-hug", "");
    this.mark("hug-type", found.type);
    this.drawHug(rectOf(el), found.label);
  }

  /** Hover and scroll updates run at most once per animation frame. */
  private readonly schedule = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.active && !this.pointerDown && this.pointer) this.updateHover(this.pointer);
      else if (this.hugged) this.drawHug(rectOf(this.hugged), detectOne(this.hugged, this.hostname).label);
      if (this.selection) {
        const rects = this.selection.elements.map(rectOf);
        this.ui.moveSelection(rects, unionOf(rects)!);
      }
    });
  };

  private updateHover(p: Point) {
    const under = this.doc
      .elementsFromPoint(p.x, p.y)
      .find((el) => el !== this.ui.host && !this.ui.host.contains(el));
    const vw = this.doc.defaultView?.innerWidth ?? 0;
    const vh = this.doc.defaultView?.innerHeight ?? 0;
    const target = snapTarget(under ?? null, { viewportArea: vw * vh, host: this.ui.host, hostname: this.hostname });
    if (target !== this.hugged) this.setHug(target);
    else if (target) this.drawHug(rectOf(target), detectOne(target, this.hostname).label);
    this.ui.moveCompanion(p, target ? "curious" : "rest");
  }

  private emit() {
    for (const l of this.listeners) l(this.selection);
  }

  /** Test pages (html[data-circle-test]) can read Circle's state from attributes on the host. */
  private mark(key: string, value: string | null) {
    if (!this.testMode) return;
    const attr = `data-${key}`;
    if (value === null) this.ui.host.removeAttribute(attr);
    else this.ui.host.setAttribute(attr, value);
    if (key === "state") this.doc.documentElement.setAttribute("data-circle-state", value ?? "idle");
  }

  private unmarkAll(attr: string) {
    if (!this.testMode) return;
    for (const el of Array.from(this.doc.querySelectorAll(`[${attr}]`))) el.removeAttribute(attr);
  }
}
