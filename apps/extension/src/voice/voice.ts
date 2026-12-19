import type { ActionSession } from "../actions/session";
import { detectOne } from "../overlay/detect";
import type { Rect } from "../overlay/geometry";
import type { OverlayUI } from "../overlay/ui";
import { getSettings, onSettings } from "../settings";

/** What voice needs from the selection controller. */
export interface VoiceHost {
  onActiveChange(fn: (active: boolean) => void): () => void;
  hoveredElement(): Element | null;
  gestureInProgress(): boolean;
  isActive(): boolean;
  selectByVoice(el: Element): void;
  readonly hostname: string;
}

/** Hold Alt still over something for this long and Circle starts listening (if voice is on). */
export const DWELL_MS = 700;
/** After Alt is released, how long to wait for the last words. */
const FINAL_WAIT_MS = 2000;

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};

/**
 * "Hold Alt and speak": while Alt is held over a block, speech becomes a question about it.
 * Release Alt to ask; Esc cancels. Off by default; the microphone is used only while listening.
 */
export class VoiceSession {
  private enabled = false;
  private dwell: ReturnType<typeof setTimeout> | undefined;
  private listening = false;
  private target: Element | null = null;
  private text = "";
  private waiting: ((text: string) => void) | null = null;

  constructor(
    private readonly host: VoiceHost,
    private readonly ui: OverlayUI,
    private readonly session: ActionSession,
    private readonly opts: { doc: Document; testMode: boolean },
  ) {
    void getSettings().then((s) => (this.enabled = s.voice));
    onSettings((s) => (this.enabled = s.voice));
    host.onActiveChange((active) => (active ? this.armed() : this.released()));
    const win = opts.doc.defaultView!;
    win.addEventListener("keydown", (e) => e.key === "Escape" && this.cancel(), true);
    win.addEventListener("pointerdown", () => this.cancel(), true);
    win.addEventListener("pointermove", () => this.moved(), { capture: true, passive: true });
    chrome.runtime.onMessage.addListener((msg: { type?: string; text?: string; final?: boolean; code?: string }) => {
      if (msg?.type === "circle/voice/text") this.heard(msg.text ?? "", !!msg.final);
      if (msg?.type === "circle/voice/error") this.failed(msg.code ?? "error");
    });
  }

  private armed() {
    if (!this.enabled) return;
    this.restartDwell();
  }

  private restartDwell() {
    clearTimeout(this.dwell);
    if (this.listening) return;
    this.dwell = setTimeout(() => this.start(), DWELL_MS);
  }

  private moved() {
    if (!this.enabled || !this.host.isActive()) return;
    if (this.listening) {
      // Keep the bubble beside whatever is being pointed at now.
      const el = this.host.hoveredElement();
      if (el && el !== this.target) {
        this.target = el;
        this.render();
      }
      return;
    }
    this.restartDwell();
  }

  private start() {
    const el = this.host.hoveredElement();
    if (!this.host.isActive() || this.host.gestureInProgress() || !el) return;
    this.listening = true;
    this.target = el;
    this.text = "";
    this.render();
    this.mark("voice", "listening");
    void chrome.runtime
      .sendMessage({ type: "circle/voice/start", lang: this.opts.doc.documentElement.lang || navigator.language })
      .then((r: { ok?: boolean; code?: string } | undefined) => {
        if (!r?.ok) this.failed(r?.code ?? "unsupported");
      })
      .catch(() => this.failed("unsupported"));
  }

  private render(error?: string) {
    if (!this.target) return;
    this.ui.showListening(rectOf(this.target), detectOne(this.target, this.host.hostname).label.split(" · ")[0]!, this.text, error);
  }

  private heard(text: string, final: boolean) {
    if (!this.listening && !this.waiting) return;
    this.text = text;
    this.mark("voice-text", text);
    if (this.listening) this.render();
    if (final && this.waiting) {
      const done = this.waiting;
      this.waiting = null;
      done(text);
    }
  }

  private failed(code: string) {
    if (!this.listening) return;
    const message =
      code === "mic"
        ? "Turn on the microphone for Circle in Actions and shortcuts."
        : code === "off"
          ? "Voice is off. Turn it on in Circle's settings."
          : code === "no-speech"
            ? "I didn't hear anything."
            : "Voice isn't available in this browser.";
    this.render(message);
    this.mark("voice", `error:${code}`);
  }

  /** Alt released: stop listening, wait briefly for the last words, then ask about the block. */
  private released() {
    clearTimeout(this.dwell);
    if (!this.listening) return;
    this.listening = false;
    const el = this.target;
    void chrome.runtime.sendMessage({ type: "circle/voice/stop" }).catch(() => undefined);
    const timer = setTimeout(() => this.waiting?.(this.text), FINAL_WAIT_MS);
    this.waiting = (text) => {
      clearTimeout(timer);
      this.waiting = null;
      this.ui.hideListening();
      this.mark("voice", null);
      const question = text.trim();
      if (!question || !el) return;
      this.host.selectByVoice(el);
      // Let the action card open for the new selection, then ask.
      setTimeout(() => void this.session.run("ask", { question }, "voice"), 0);
    };
  }

  private cancel() {
    clearTimeout(this.dwell);
    if (!this.listening && !this.waiting) return;
    this.listening = false;
    this.waiting = null;
    this.ui.hideListening();
    this.mark("voice", null);
    void chrome.runtime.sendMessage({ type: "circle/voice/cancel" }).catch(() => undefined);
  }

  private mark(key: string, value: string | null) {
    if (!this.opts.testMode) return;
    if (value === null) this.ui.host.removeAttribute(`data-${key}`);
    else this.ui.host.setAttribute(`data-${key}`, value);
  }
}
