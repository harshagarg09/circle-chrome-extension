import { z } from "zod";
import { actionIds, selectionTypes } from "./actions";
import { SKILL_ID } from "./skills";

/** Actions that call a model. Save is local; Copy as table is local for real tables. */
export const aiActionIds = ["summarize", "explain", "ask", "draft-reply", "add-to-calendar", "copy-table"] as const;
export type AiActionId = (typeof aiActionIds)[number];

export const tones = ["friendly", "brief", "formal"] as const;
export type Tone = (typeof tones)[number];

export const pageContext = z.object({
  title: z.string().max(300),
  url: z.string().max(2000),
  domain: z.string().max(253),
  headings: z.array(z.string().max(200)).max(30),
  /** Text around the selection (its section), trimmed. */
  around: z.string().max(4000).optional(),
  /** Cleaned full page text, only when the action needs it. */
  fullText: z.string().max(16000).optional(),
  author: z.string().max(200).optional(),
  published: z.string().max(60).optional(),
});
export type PageContext = z.infer<typeof pageContext>;

export const selectionPayload = z.object({
  type: z.enum(selectionTypes),
  label: z.string().max(120),
  text: z.string().max(20000),
  /** Image crop of the selection (charts, images), as a data URL. */
  image: z.string().max(4_000_000).regex(/^data:image\/(png|jpeg|webp);base64,/).optional(),
});
export type SelectionPayload = z.infer<typeof selectionPayload>;

export const aiRunRequest = z.object({
  action: z.enum(aiActionIds),
  selection: selectionPayload,
  page: pageContext,
  /** For Ask anything and follow-ups. */
  question: z.string().max(1000).optional(),
  /** The previous answer, for follow-up questions. */
  previousAnswer: z.string().max(4000).optional(),
  tone: z.enum(tones).optional(),
  /** Things Circle has learned that help this action (sign-off, name). */
  memory: z.object({ firstName: z.string().max(60).optional(), signoff: z.string().max(60).optional() }).optional(),
  /** For calendar extraction: the user's local date and time zone. */
  now: z.object({ iso: z.string().max(40), timeZone: z.string().max(60) }).optional(),
  /** The user lets Circle search the web for questions the page can't answer (What I know → on by default). */
  web: z.boolean().optional(),
  /** A community skill to run. The server loads its recipe; the client never sends the instruction. */
  skillId: z.string().regex(SKILL_ID).optional(),
});
export type AiRunRequest = z.infer<typeof aiRunRequest>;

/** Structured outputs. */
export const calendarEvent = z.object({
  title: z.string().min(1).max(200),
  /** Local date-time, ISO 8601 without offset, e.g. 2026-12-10T15:00 */
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/).optional(),
  allDay: z.boolean().default(false),
  location: z.string().max(200).optional(),
  notes: z.string().max(1000).optional(),
});
export type CalendarEvent = z.infer<typeof calendarEvent>;

export const tableData = z.object({
  columns: z.array(z.string().max(200)).min(1).max(50),
  rows: z.array(z.array(z.string().max(1000)).max(50)).max(500),
});
export type TableData = z.infer<typeof tableData>;

/** Server-sent events from POST /ai/run. */
export type AiStreamEvent =
  | { event: "delta"; data: { text: string } }
  | { event: "json"; data: unknown }
  /** Circle is searching the web (sent once, before the answer). */
  | { event: "status"; data: { searching: true } }
  /** The web pages the answer cites, in order, sent before "done". */
  | { event: "sources"; data: { sources: WebSource[] } }
  | { event: "done"; data: { model: string; usage: { inputTokens: number; outputTokens: number }; ms: number } }
  | { event: "error"; data: { code: string; message: string } };

/** Which actions return JSON instead of streamed text. */
export interface WebSource {
  title: string;
  url: string;
}

export const jsonActions: readonly AiActionId[] = ["add-to-calendar", "copy-table"];

export const MODELS = {
  fast: "claude-haiku-5-5",
  strong: "claude-sonnet-5-5",
} as const;

// Keep actionIds referenced so the two lists stay in step at compile time.
const _check: readonly (typeof actionIds)[number][] = aiActionIds;
void _check;
