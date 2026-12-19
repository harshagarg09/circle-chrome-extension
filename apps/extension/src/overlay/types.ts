import type { SelectionMethod, SelectionType } from "@circle/shared/actions";
import type { Rect } from "./geometry";

/** What the user picked. Phase 2 turns this into 3 ready actions. */
export interface CircleSelection {
  method: SelectionMethod;
  type: SelectionType;
  label: string;
  elements: Element[];
  /** Union of the selected blocks, in viewport coordinates at selection time. */
  rect: Rect;
  /** Visible text of the selection, capped at 20,000 characters. */
  text: string;
}

export interface ActivateOptions {
  /** "alt" ends when Alt is released; "menu" stays until something is picked or Esc. */
  source: "alt" | "menu";
  /** Where the pointer was when Alt went down (the loader saw it; the overlay may be brand new). */
  point?: { x: number; y: number };
}

/** The overlay's API, shared with the always-on loader through the content-script world. */
export interface CircleOverlayApi {
  activate(opts: ActivateOptions): void;
  deactivate(): void;
  clear(): void;
  getSelection(): CircleSelection | null;
  onSelection(listener: (s: CircleSelection | null) => void): () => void;
  /** False once the extension was reloaded or updated under this copy. */
  alive?(): boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __circle: CircleOverlayApi | undefined;
}

/** Put a disconnected overlay to rest, so a fresh one can take over the page. */
export function retireOverlay() {
  const old = globalThis.__circle;
  if (!old) return;
  try {
    old.deactivate();
    old.clear();
  } catch {
    /* already gone */
  }
  globalThis.__circle = undefined;
}
