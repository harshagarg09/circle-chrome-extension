import type { AiRunRequest } from "@circle/shared/ai";
import type { ModelCall, Provider, ToolEvent, Usage } from "./providers";

/**
 * A stand-in model for local development and tests: no key, no network, no cost.
 * Answers are simple but shaped like real ones, so the whole flow can be exercised.
 */
export class MockProvider implements Provider {
  readonly name = "mock";
  constructor(private readonly delayMs = 12) {}

  async stream(call: ModelCall, onText: (text: string) => void, onTool?: (e: ToolEvent) => void): Promise<Usage> {
    let answer = mockAnswer(call.request);
    // With search allowed, a follow-up (or a question that says "latest" or "search") searches once.
    const q = call.request.question ?? "";
    if (call.webSearch && (call.request.previousAnswer || /\b(search|latest|current|today|price|flights?)\b/i.test(q))) {
      onText("Let me look that up. ");
      onTool?.({ type: "searching" });
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      onTool?.({ type: "source", title: "Example source about this", url: "https://example.com/answer" });
      answer = `From the web: an answer to "${q.slice(0, 60)}", checked against one source.`;
    }
    for (const piece of answer.match(/\S+\s*/g) ?? [answer]) {
      if (call.signal?.aborted) break;
      onText(piece);
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    }
    return { inputTokens: Math.ceil(call.user.length / 4), outputTokens: Math.ceil(answer.length / 4) };
  }
}

const sentences = (t: string) => t.match(/[^.!?\n]+[.!?]?/g)?.map((s) => s.trim()).filter((s) => s.length > 3) ?? [];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function mockEvent(req: AiRunRequest) {
  const t = req.selection.text;
  const year = Number((req.now?.iso ?? "2026-01-01").slice(0, 4));
  const md = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i);
  const month = md ? MONTHS.indexOf(md[1]!.toLowerCase().slice(0, 3)) + 1 : 1;
  const day = md ? Number(md[2]) : 1;
  const times = [...t.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi)];
  const range = t.match(/\b(\d{1,2})\s*(?:to|-|–)\s*(\d{1,2})\s*(am|pm)\b/i);
  const to24 = (h: number, ap: string) => (ap.toLowerCase() === "pm" && h < 12 ? h + 12 : ap.toLowerCase() === "am" && h === 12 ? 0 : h);
  let sh = 9, sm = 0, eh: number | undefined, em = 0;
  if (range) {
    sh = to24(Number(range[1]), range[3]!);
    eh = to24(Number(range[2]), range[3]!);
  } else if (times[0]) {
    sh = to24(Number(times[0][1]), times[0][3]!);
    sm = Number(times[0][2] ?? 0);
    if (times[1]) {
      eh = to24(Number(times[1][1]), times[1][3]!);
      em = Number(times[1][2] ?? 0);
    }
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${year}-${pad(month)}-${pad(day)}`;
  const room = t.match(/\b(room|hall|lab|auditorium)\s*[\w-]*\d*\b/i)?.[0];
  const titleSentence = sentences(t).find((s) => /hours|meeting|lecture|exam|class|event/i.test(s)) ?? sentences(t)[0] ?? "Event";
  const title = /office hours/i.test(t) ? "Office hours" : titleSentence.slice(0, 60);
  return {
    title,
    start: `${date}T${pad(sh)}:${pad(sm)}`,
    ...(eh !== undefined ? { end: `${date}T${pad(eh)}:${pad(em)}` } : {}),
    allDay: false,
    ...(room ? { location: room.replace(/^\w/, (c) => c.toUpperCase()) } : {}),
  };
}

function mockTable(req: AiRunRequest) {
  const lines = req.selection.text.split("\n").map((l) => l.trim()).filter(Boolean);
  const split = (l: string) => (l.includes("\t") ? l.split("\t") : l.split(/\s*[:,|]\s*/)).map((c) => c.trim());
  const rows = lines.map(split);
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
  return { columns: pad(rows[0] ?? ["Value"]).map((c, i) => c || `Column ${i + 1}`), rows: rows.slice(1).map(pad) };
}

export function mockAnswer(req: AiRunRequest & { skill?: { name: string; output: string } }): string {
  const s = sentences(req.selection.text);
  if (req.skill && (req.skill.output === "answer" || req.skill.output === "draft")) {
    const answer = req.question ? ` (${req.question})` : "";
    return `${req.skill.name}${answer}: ${s[0] ?? req.selection.text.slice(0, 160)}`;
  }
  const numbers = req.selection.text.match(/\d[\d,.]*\s*(?:words|hours|%|students|rows)?/g) ?? [];
  switch (req.action) {
    case "summarize":
      return s.length < 3 ? s[0] ?? "There is not much here to summarize." : s.slice(0, 3).map((x) => `- ${x}`).join("\n");
    case "explain":
      if (req.selection.type === "chart" || req.selection.type === "table") {
        return `This ${req.selection.type} compares ${s[0] ?? "a few values"}.\n\nKey numbers: ${numbers.slice(0, 4).join(", ") || "none written"}.\n\nIn short: ${s[s.length - 1] ?? "the largest value stands out"}.`;
      }
      return `In plain words: ${s[0] ?? req.selection.text.slice(0, 160)}${s[1] ? ` ${s[1]}` : ""}`;
    case "ask":
      return `About "${req.question ?? "this"}": ${s[0] ?? "the selection does not say."}`;
    case "draft-reply": {
      const sender = req.selection.text.match(/\b(?:best|thanks|regards),?\s+(\w+)/i)?.[1] ?? "there";
      const name = req.memory?.firstName ?? "";
      const close = req.memory?.signoff ?? "Best,";
      const body =
        req.tone === "brief"
          ? "Thanks for the note. I'll send it by Thursday evening."
          : req.tone === "formal"
            ? "Thank you for your message. I will send the requested draft by Thursday evening, ahead of your deadline."
            : "Thanks for the reminder. I'll send it by Thursday evening so you have it in time.";
      return `Hi ${sender},\n\n${body}\n\n${close}${name ? `\n${name}` : ""}`;
    }
    case "add-to-calendar":
      return JSON.stringify(mockEvent(req));
    case "copy-table":
      return JSON.stringify(mockTable(req));
  }
}
