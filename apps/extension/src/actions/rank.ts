import { READY_ACTION_COUNT, type ActionId, type SelectionType } from "@circle/shared/actions";
import { DATE_RE, TIME_RE } from "../overlay/detect";

export interface RankedAction {
  id: ActionId;
  label: string;
  score: number;
}

/** Picks per selection type, kept on the device: { table: { "copy-table": 4 } }. */
export type PickCounts = Partial<Record<SelectionType, Partial<Record<ActionId, number>>>>;

/** Starting scores by what was selected (higher is better). "ask" lives in the input box, not in the list. */
const PRIORS: Record<SelectionType, Partial<Record<ActionId, number>>> = {
  text: { summarize: 0.7, explain: 0.68, save: 0.6, "copy-table": 0.4 },
  table: { "copy-table": 0.9, explain: 0.7, save: 0.6, summarize: 0.4 },
  chart: { explain: 0.9, "copy-table": 0.75, save: 0.6, summarize: 0.3 },
  image: { explain: 0.85, save: 0.7, "copy-table": 0.2 },
  code: { explain: 0.9, "copy-table": 0.7, save: 0.6 },
  email: { "draft-reply": 0.9, summarize: 0.7, save: 0.4, explain: 0.3 },
  event: { "add-to-calendar": 0.95, save: 0.6, explain: 0.4, "copy-table": 0.3 },
  price: { save: 0.8, explain: 0.5, "copy-table": 0.4 },
  address: { "copy-table": 0.8, save: 0.7, explain: 0.3 },
  form: { explain: 0.85, save: 0.5, summarize: 0.3 },
};

export interface RankInput {
  type: SelectionType;
  text: string;
  hostname: string;
  blockCount: number;
}

const EMAIL_HOST = /^mail\.google\.com$|(^|\.)outlook\.(live|office|office365)\.com$/;

/** The label the user sees: specific beats generic ("Explain this chart"). */
export function labelFor(id: ActionId, input: RankInput): string {
  const what: Partial<Record<SelectionType, string>> = { chart: "chart", table: "table", code: "code", image: "image", form: "form" };
  switch (id) {
    case "explain":
      return what[input.type] ? `Explain this ${what[input.type]}` : "Explain this";
    case "summarize":
      return input.blockCount > 1 ? `Summarize these ${input.blockCount} blocks` : input.type === "email" ? "Summarize this email" : "Summarize";
    case "copy-table":
      return input.type === "table" || input.type === "chart" ? "Copy as table" : "Copy as clean text";
    case "draft-reply":
      return "Draft a reply";
    case "add-to-calendar":
      return "Add to calendar";
    case "save":
      return "Save to folder";
    case "ask":
      return "Ask anything";
  }
}

/** Rank every action for this selection. The first 3 are the ready actions (keys 1, 2, 3). */
export function rankActions(input: RankInput, picks: PickCounts = {}): RankedAction[] {
  const scores = new Map<ActionId, number>(Object.entries(PRIORS[input.type]) as Array<[ActionId, number]>);
  const bump = (id: ActionId, by: number) => scores.set(id, (scores.get(id) ?? 0) + by);

  // Context: what the page and text suggest.
  if (EMAIL_HOST.test(input.hostname) && input.type === "text") bump("draft-reply", 0.5);
  if (input.type !== "event" && DATE_RE.test(input.text) && TIME_RE.test(input.text)) bump("add-to-calendar", 0.75);
  if (input.type === "text") {
    if (input.text.length > 600) bump("summarize", 0.15);
    else bump("explain", 0.1);
  }

  // Personal history: what this person picked for this kind of selection (at most +0.5).
  const mine = picks[input.type] ?? {};
  for (const [id, n] of Object.entries(mine) as Array<[ActionId, number]>) bump(id, Math.min(0.5, 0.08 * n));

  return [...scores.entries()]
    .filter(([id]) => id !== "ask")
    .map(([id, score]) => ({ id, score, label: labelFor(id, input) }))
    .sort((a, b) => b.score - a.score);
}

export const readyActions = (ranked: readonly RankedAction[]) => ranked.slice(0, READY_ACTION_COUNT);
export const moreActions = (ranked: readonly RankedAction[]) => ranked.slice(READY_ACTION_COUNT);
