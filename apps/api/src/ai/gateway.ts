import { calendarEvent, jsonActions, MODELS, tableData, type AiRunRequest, type AiStreamEvent } from "@circle/shared/ai";
import { isOnVoice } from "@circle/shared/brand";
import { buildUserPrompt, canSearch, chooseModel, SYSTEM_PROMPT } from "./prompts";
import { ProviderError, type Provider, type ToolEvent } from "./providers";

/** Searches per answer: enough to check a fact from two angles, few enough to stay quick. */
const MAX_SEARCHES = 3;
/** Sources shown under an answer. */
const MAX_SOURCES = 5;

/** Room for the visible answer (thinking, where a model can't turn it off, gets extra on top). */
const MAX_TOKENS: Record<AiRunRequest["action"], number> = {
  summarize: 600,
  explain: 800,
  ask: 800,
  "draft-reply": 800,
  "add-to-calendar": 600,
  "copy-table": 4000,
};

/** Strip exclamation marks and emoji the model might still produce: Circle's voice is enforced, not hoped for. */
export function calm(text: string): string {
  return isOnVoice(text) ? text : text.replace(/!/g, ".").replace(/\p{Extended_Pictographic}️?/gu, "");
}

/**
 * Every JSON value in the model's answer, whatever it wrapped it in: a code fence, a sentence
 * before it, an array of several, or a wrapper object like {"event": {...}} or {"events": [...]}.
 */
export function jsonCandidates(text: string): unknown[] {
  const found: unknown[] = [];
  const push = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(push);
    else if (v && typeof v === "object") {
      const entries = Object.entries(v as Record<string, unknown>);
      // A single wrapper key around the real thing: unwrap it.
      if (entries.length === 1 && entries[0]![1] && typeof entries[0]![1] === "object") push(entries[0]![1]);
      else found.push(v);
    }
  };
  // Walk the text and parse each balanced {...} or [...] at the top level.
  for (let i = 0; i < text.length; i++) {
    const open = text[i];
    if (open !== "{" && open !== "[") continue;
    let depth = 0;
    let inString = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (c === "\\") j++;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") {
        depth--;
        if (depth === 0) {
          try {
            push(JSON.parse(text.slice(i, j + 1)));
            i = j;
          } catch {
            // not JSON after all; keep scanning
          }
          break;
        }
      }
    }
  }
  return found;
}

// ---------- tidying what real models send ----------

const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/** "2026-12-10T15:00:00+05:30" → "2026-12-10T15:00"; anything unreadable stays as it was (and fails validation). */
function localTime(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const m = v.trim().match(LOCAL_TIME);
  if (!m) return v;
  return m[2] ? `${m[1]}T${m[2]}:${m[3]}` : m[1];
}

/**
 * Real models write the same event in slightly different shapes: null for "unknown", seconds or a
 * time zone on times, allDay missing or as a string. Accept those; reject only what's really wrong.
 */
export function tidyEvent(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === undefined || (typeof v === "string" && !v.trim())) continue;
    out[k] = typeof v === "string" ? v.trim() : v;
  }
  if (out.start !== undefined) out.start = localTime(out.start);
  if (out.end !== undefined) out.end = localTime(out.end);
  if (out.allDay === "true" || out.allDay === "false") out.allDay = out.allDay === "true";
  if (out.allDay === undefined && typeof out.start === "string") out.allDay = out.start.length === 10;
  // An end that isn't after the start is noise; drop it rather than reject the event.
  if (typeof out.start === "string" && typeof out.end === "string" && out.end <= out.start && out.end.length === out.start.length) delete out.end;
  return out;
}

/** Tables: numbers and nulls in cells become strings; short rows are padded, long rows trimmed. */
export function tidyTable(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const t = raw as { columns?: unknown; rows?: unknown };
  if (!Array.isArray(t.columns) || !Array.isArray(t.rows)) return raw;
  const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "string" ? v : String(v));
  const columns = t.columns.map(cell);
  const rows = t.rows.filter(Array.isArray).map((r: unknown[]) => {
    const row = r.map(cell).slice(0, columns.length);
    while (row.length < columns.length) row.push("");
    return row;
  });
  return { columns, rows };
}

/**
 * Below this, a text answer is treated as broken (empty, or stray characters like "H:") and asked
 * for again, once. Short but real answers ("Yes.", a one-sentence summary) are well above it.
 */
const MIN_ANSWER_CHARS: Record<AiRunRequest["action"], number> = {
  summarize: 3,
  explain: 3,
  ask: 1,
  "draft-reply": 12,
  "add-to-calendar": 0,
  "copy-table": 0,
};
/** Words are held back until the answer is clearly under way, so a broken start can be retried unseen. */
const HOLD_CHARS = 40;

/**
 * Runs one action and emits stream events. Text actions stream deltas;
 * JSON actions are validated against their schema and retried once if invalid.
 */
/** A request as the gateway runs it: the client's request, plus a skill's recipe loaded on the server. */
export type GatewayRequest = AiRunRequest & { skill?: { name: string; instruction: string; output: "answer" | "draft" | "table" | "event" } };

export async function runAction(
  req: GatewayRequest,
  provider: Provider,
  emit: (e: AiStreamEvent) => void,
  signal?: AbortSignal,
  /** For evals: sees each attempt's raw model text, so failures can be diagnosed. */
  debug?: { onAttempt?: (text: string, usage: { stopReason?: string }) => void },
): Promise<void> {
  const started = Date.now();
  const model = provider.name === "mock" ? "mock" : chooseModel(req, provider.models ?? MODELS);
  const search = canSearch(req);
  const call = {
    model,
    system: SYSTEM_PROMPT,
    user: buildUserPrompt(req, { webSearch: search }),
    ...(search ? { webSearch: { maxUses: MAX_SEARCHES, timeZone: req.now?.timeZone } } : {}),
    image: req.selection.image,
    maxTokens: MAX_TOKENS[req.action],
    request: req,
    signal,
  };

  try {
    if (jsonActions.includes(req.action)) {
      const isEvent = req.action === "add-to-calendar";
      const schema = isEvent ? calendarEvent : tableData;
      let user = call.user;
      for (let attempt = 0; attempt < 2; attempt++) {
        let text = "";
        const usage = await provider.stream({ ...call, user }, (t) => (text += t));
        debug?.onAttempt?.(text, usage);
        const candidates = jsonCandidates(text);
        // The model says there's no date to work with: tell the user plainly, no second try.
        if (isEvent && candidates.some((c) => typeof c === "object" && c !== null && "none" in c && !("start" in c))) {
          emit({ event: "error", data: { code: "no_event", message: "I couldn't find a date there. Try circling the sentence with the date in it." } });
          return;
        }
        // Several events (a deadline and a meeting, say): prefer one with a time, then the first.
        const valid = candidates
          .map((c) => schema.safeParse(isEvent ? tidyEvent(c) : tidyTable(c)))
          .filter((r) => r.success)
          .map((r) => r.data as { start?: string });
        const best = isEvent ? (valid.find((e) => (e.start ?? "").includes("T")) ?? valid[0]) : valid[0];
        if (best) {
          emit({ event: "json", data: best });
          emit({ event: "done", data: { model, usage, ms: Date.now() - started } });
          return;
        }
        // Say what was wrong, so the second try isn't a copy of the first.
        const first = candidates[0];
        const check = first === undefined ? null : schema.safeParse(isEvent ? tidyEvent(first) : tidyTable(first));
        const problem =
          first === undefined || !check || check.success
            ? "there was no JSON object in it"
            : check.error.issues.map((i) => `${i.path.join(".") || "value"}: ${i.message}`).slice(0, 4).join("; ");
        user = `${call.user}\n\nYour last answer couldn't be used (${problem}). Return only the JSON object, in exactly the format given in the rules.`;
      }
      emit({ event: "error", data: { code: "bad_output", message: "I couldn't read that clearly. Try selecting a little more." } });
      return;
    }

    const min = MIN_ANSWER_CHARS[req.action];
    for (let attempt = 0; attempt < 2; attempt++) {
      let pending = "";
      let sent = 0;
      let total = "";
      let searching = false;
      const sources = new Map<string, string>();
      const onTool = (e: ToolEvent) => {
        if (e.type === "searching") {
          if (!searching) emit({ event: "status", data: { searching: true } });
          searching = true;
          // Anything written before a search is a lead-in ("Let me check"): drop it if unseen.
          if (sent === 0) pending = total = "";
        } else if (sources.size < MAX_SOURCES && /^https?:\/\//.test(e.url) && !sources.has(e.url)) {
          sources.set(e.url, e.title.slice(0, 200));
        }
      };
      const usage = await provider.stream(call, (t) => {
        pending += t;
        total += t;
        if (sent === 0 && total.trim().length < HOLD_CHARS) return; // hold the start back
        // Send whole words only, so a calm() fix never splits a word.
        const cut = pending.lastIndexOf(" ");
        if (cut > 0) {
          emit({ event: "delta", data: { text: calm(pending.slice(0, cut + 1)) } });
          sent += cut + 1;
          pending = pending.slice(cut + 1);
        }
      }, onTool);
      debug?.onAttempt?.(total, usage);
      if (sent === 0 && total.trim().length < min && attempt === 0) continue; // nearly empty: ask once more, unseen
      if (sent === 0 && total.trim().length < min) {
        emit({ event: "error", data: { code: "bad_output", message: "That didn't come out right. Try again." } });
        return;
      }
      if (pending) emit({ event: "delta", data: { text: calm(pending) } });
      if (sources.size) emit({ event: "sources", data: { sources: [...sources].map(([url, title]) => ({ url, title })) } });
      emit({ event: "done", data: { model, usage, ms: Date.now() - started } });
      return;
    }
  } catch (err) {
    if (signal?.aborted) return;
    const code = err instanceof ProviderError ? err.code : "unavailable";
    const message =
      code === "rate_limited" || code === "overloaded"
        ? "Circle is busy right now. Try again in a moment."
        : "That didn't work. Try again.";
    emit({ event: "error", data: { code, message } });
  }
}
