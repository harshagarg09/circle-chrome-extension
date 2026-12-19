/**
 * Speech recognition for "Hold Alt and speak". An offscreen document, because pages
 * would each ask for the microphone; here it is asked once, for Circle, on the settings page.
 * Listens only between voice/start and voice/stop (while Alt is held).
 */
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

const Ctor = (globalThis as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ??
  (globalThis as unknown as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;

let rec: Recognition | null = null;
let finalText = "";

const send = (msg: Record<string, unknown>) => void chrome.runtime.sendMessage({ ...msg, to: "background" }).catch(() => undefined);

chrome.runtime.onMessage.addListener((msg: { type: string; to?: string; lang?: string }) => {
  if (msg.to !== "offscreen") return;
  if (msg.type === "voice/start") {
    if (!Ctor) return send({ type: "voice/error", code: "unsupported" });
    rec?.abort();
    finalText = "";
    rec = new Ctor();
    rec.lang = msg.lang || navigator.language;
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        if (r.isFinal) finalText += r[0]!.transcript;
        else interim += r[0]!.transcript;
      }
      send({ type: "voice/text", text: (finalText + interim).trim(), final: false });
    };
    rec.onerror = (e) => send({ type: "voice/error", code: e.error === "not-allowed" || e.error === "service-not-allowed" ? "mic" : e.error });
    rec.onend = () => {
      send({ type: "voice/text", text: finalText.trim(), final: true });
      rec = null;
    };
    rec.start();
  } else if (msg.type === "voice/stop") {
    rec?.stop();
  } else if (msg.type === "voice/cancel") {
    rec?.abort();
    rec = null;
  }
});
