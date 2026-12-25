/**
 * Circle's agent: for typed questions, the model can call tools in a loop instead of
 * guessing. Each step sends the whole conversation so far (the question, every model reply,
 * every tool call and its result) and gets the next reply, until the model answers.
 *
 * This file has no dependencies, so the extension, the server and the demo script share it.
 */

/** Steps per question: enough for a few tool calls and the answer. */
export const AGENT_MAX_STEPS = 6;

/** A tool as the model sees it: a name, what it's for, and the shape of its input (JSON Schema). */
export interface ToolSpec {
  name: AgentToolName;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
}

export type AgentToolName = "calculate" | "days_between" | "convert_currency" | "find_on_page" | "search_web";

export const AGENT_TOOLS: ToolSpec[] = [
  {
    name: "calculate",
    description:
      "Works out a math expression exactly. Use it for every calculation, however small: never do arithmetic in your head. " +
      "Supports + - * / % ^, parentheses, pi, e, and the functions exp, ln, log10, sqrt, abs, round(x, digits), floor, ceil, min, max, sum, fib(n) (the nth Fibonacci number, fib(1) = fib(2) = 1).",
    input_schema: {
      type: "object",
      properties: { expression: { type: "string", description: "For example: sum(exp(fib(1)), exp(fib(2))) or (1299 * 3) * 0.82" } },
      required: ["expression"],
      additionalProperties: false,
    },
  },
  {
    name: "days_between",
    description:
      "Counts the days between two dates, and gives the weekday of each. Use it for deadlines, expiry dates, ages and 'how long until'. Leave 'to' out to count from today.",
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "A date as YYYY-MM-DD" },
        to: { type: "string", description: "A date as YYYY-MM-DD. Leave out for today." },
      },
      required: ["from"],
      additionalProperties: false,
    },
  },
  {
    name: "convert_currency",
    description:
      "Converts money between currencies at the official reference rate (European Central Bank and other central banks, through frankfurter.dev). Gives the rate and its date. Optionally for a past date.",
    input_schema: {
      type: "object",
      properties: {
        amount: { type: "number", description: "How much money, for example 1299" },
        from: { type: "string", description: "Three-letter currency code, for example INR" },
        to: { type: "string", description: "Three-letter currency code, for example USD" },
        date: { type: "string", description: "Optional: YYYY-MM-DD for a past rate" },
      },
      required: ["amount", "from", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "find_on_page",
    description:
      "Searches the text of the page the user is on (not only what they selected) and returns the matching lines. Use it when the answer may be elsewhere on the page.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "A word or short phrase, for example 'refund' or 'total'" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "search_web",
    description:
      "Searches the web and returns a short answer with its sources. Use it for facts that change or aren't on the page: prices, schedules, rules, news. " +
      "The query must never contain personal details (names of people, emails, phone numbers, account, membership or booking numbers).",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "A general search, for example 'IndiGo BluChip redeem flights'" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
];

/** What a tool failure tells the model: what went wrong and how to call it right. */
export class ToolError extends Error {}

// ---------- the conversation ----------

export type AgentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  // Kept exactly as the model sent them, because the API needs them back.
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string };

export interface ToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

/** Everything after the first question: model replies, and the tool results sent back. */
export type AgentTurn = { role: "assistant"; content: AgentBlock[] } | { role: "user"; content: ToolResultBlock[] };

/** What the user sees, step by step. */
export type AgentEvent =
  | { type: "step"; n: number }
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; id: string; name: string; ok: boolean; result: string }
  | { type: "answer"; text: string; steps: number };

export interface StepReply {
  content: AgentBlock[];
  /** "tool_use" when the model wants tool results; "end_turn" when it has answered. */
  stop: string;
}

/**
 * The loop. `step` sends the conversation so far and returns the model's next reply;
 * `runTool` runs one tool and returns its result (or throws a ToolError).
 */
export async function runAgent(opts: {
  step: (turns: AgentTurn[]) => Promise<StepReply>;
  runTool: (name: string, input: Record<string, unknown>) => Promise<unknown>;
  onEvent?: (e: AgentEvent) => void;
  maxSteps?: number;
}): Promise<{ answer: string; turns: AgentTurn[] }> {
  const turns: AgentTurn[] = [];
  const max = opts.maxSteps ?? AGENT_MAX_STEPS;
  for (let n = 1; n <= max; n++) {
    opts.onEvent?.({ type: "step", n });
    const reply = await opts.step(turns);
    turns.push({ role: "assistant", content: reply.content });
    const text = reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    const calls = reply.content.filter((b): b is Extract<AgentBlock, { type: "tool_use" }> => b.type === "tool_use");
    if (!calls.length || reply.stop !== "tool_use") {
      opts.onEvent?.({ type: "answer", text, steps: n });
      return { answer: text, turns };
    }
    if (text) opts.onEvent?.({ type: "text", text });
    const results: ToolResultBlock[] = [];
    for (const call of calls) {
      opts.onEvent?.({ type: "tool_call", id: call.id, name: call.name, input: call.input });
      let content: string;
      let ok = true;
      try {
        const out = await opts.runTool(call.name, call.input ?? {});
        content = typeof out === "string" ? out : JSON.stringify(out);
      } catch (e) {
        ok = false;
        content = e instanceof ToolError ? e.message : `The tool failed: ${e instanceof Error ? e.message : String(e)}. Try once more, or answer without it.`;
      }
      opts.onEvent?.({ type: "tool_result", id: call.id, name: call.name, ok, result: content });
      results.push({ type: "tool_result", tool_use_id: call.id, content, ...(ok ? {} : { is_error: true }) });
    }
    turns.push({ role: "user", content: results });
  }
  const answer = "I couldn't finish that in a few steps. Try asking one thing at a time.";
  opts.onEvent?.({ type: "answer", text: answer, steps: max });
  return { answer, turns };
}

/** The whole run as Markdown: question, each reply, tool call and result, and the answer. */
export function agentLog(question: string, events: AgentEvent[], meta: { page?: string; selection?: string; model?: string } = {}): string {
  const out: string[] = [`### Question\n\n${question}`];
  if (meta.page) out.push(`Page: ${meta.page}`);
  if (meta.selection) out.push(`Selected:\n\n> ${meta.selection.replace(/\n/g, "\n> ")}`);
  for (const e of events) {
    if (e.type === "step") out.push(`#### Step ${e.n}${meta.model ? ` (${meta.model})` : ""}`);
    else if (e.type === "text") out.push(`Model: ${e.text}`);
    else if (e.type === "tool_call") out.push(`Tool call: \`${e.name}(${JSON.stringify(e.input)})\``);
    else if (e.type === "tool_result") out.push(`${e.ok ? "Tool result" : "Tool error"}: \`${e.result.slice(0, 1500)}\``);
    else out.push(`### Answer (after ${e.steps} ${e.steps === 1 ? "step" : "steps"})\n\n${e.text}`);
  }
  return out.join("\n\n");
}

// ---------- the tools that need nothing but code ----------

const FUNCS: Record<string, (...a: number[]) => number> = {
  exp: Math.exp,
  ln: Math.log,
  log10: Math.log10,
  sqrt: Math.sqrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  sum: (...a) => a.reduce((s, x) => s + x, 0),
  fib: (n) => {
    if (!Number.isInteger(n) || n < 0 || n > 1000) throw new ToolError(`fib(n) needs a whole number from 0 to 1000, not ${n}.`);
    let [a, b] = [0, 1];
    for (let i = 0; i < n; i++) [a, b] = [b, a + b];
    return a;
  },
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

/** A small, safe calculator (no eval): numbers, + - * / % ^, parentheses, constants and FUNCS. */
export function calculate(expression: string): { expression: string; result: number } {
  if (typeof expression !== "string" || !expression.trim()) throw new ToolError('calculate needs an "expression", for example "2 * (3 + 4)".');
  const src = expression.replace(/,(?=\d{3}\b)/g, "").replace(/[×]/g, "*").replace(/[÷]/g, "/").replace(/\*\*/g, "^");
  let i = 0;
  const fail = (what: string): never => {
    throw new ToolError(`${what} at position ${i + 1} of "${expression}". Write plain math such as "exp(1) + 2^3".`);
  };
  const ws = () => {
    while (src[i] === " ") i++;
  };
  const expr = (): number => {
    let v = term();
    for (ws(); src[i] === "+" || src[i] === "-"; ws()) v = src[i++] === "+" ? v + term() : v - term();
    return v;
  };
  const term = (): number => {
    let v = unary();
    for (ws(); src[i] === "*" || src[i] === "/" || src[i] === "%"; ws()) {
      const op = src[i++];
      const r = unary();
      if ((op === "/" || op === "%") && r === 0) throw new ToolError(`Division by zero in "${expression}".`);
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  };
  // A sign applies after powers (-2^2 = -4); powers go right to left (2^3^2 = 2^9).
  const unary = (): number => {
    ws();
    if (src[i] === "-") return i++, -unary();
    if (src[i] === "+") return i++, unary();
    return power();
  };
  const power = (): number => {
    const base = atom();
    ws();
    if (src[i] === "^") {
      i++;
      return base ** unary();
    }
    return base;
  };
  const atom = (): number => {
    ws();
    if (src[i] === "(") {
      i++;
      const v = expr();
      ws();
      if (src[i] !== ")") fail("Missing ')'");
      i++;
      return v;
    }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    const word = /^[a-z_][a-z0-9_]*/i.exec(src.slice(i));
    if (!word) return src[i] === undefined ? fail("The expression ends too early") : fail(`Unexpected "${src[i]}"`);
    const name = word[0].toLowerCase();
    i += word[0].length;
    ws();
    if (src[i] !== "(") {
      if (name in CONSTS) return CONSTS[name]!;
      throw new ToolError(`Unknown name "${word[0]}" in "${expression}". Use numbers, pi, e, or a function: ${Object.keys(FUNCS).join(", ")}.`);
    }
    const fn = FUNCS[name];
    if (!fn) throw new ToolError(`Unknown function "${word[0]}". Use one of: ${Object.keys(FUNCS).join(", ")}.`);
    i++;
    const args: number[] = [];
    ws();
    if (src[i] !== ")") {
      for (;;) {
        args.push(expr());
        ws();
        if (src[i] === ",") {
          i++;
          continue;
        }
        break;
      }
    }
    if (src[i] !== ")") fail(`Missing ')' after the arguments of ${name}`);
    i++;
    return fn(...args);
  };
  const result = expr();
  ws();
  if (i < src.length) fail(`Unexpected "${src[i]}"`);
  if (!Number.isFinite(result)) throw new ToolError(`"${expression}" doesn't give a finite number (it is ${result}). Check the expression.`);
  return { expression, result: Number(result.toPrecision(15)) };
}

const DAY = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function parseDay(v: unknown, field: string): number {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ToolError(`"${field}" must be a date written as YYYY-MM-DD, for example 2027-03-31. Got: ${JSON.stringify(v)}.`);
  const t = Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)));
  if (new Date(t).toISOString().slice(0, 10) !== v) throw new ToolError(`"${v}" isn't a real date. Check the month and day.`);
  return t;
}

/** Days from one date to another (negative if "to" is earlier), with weekdays. `today` is the user's local date. */
export function daysBetween(input: { from?: unknown; to?: unknown }, today: string) {
  const from = parseDay(input.from, "from");
  const toStr = input.to === undefined || input.to === "" ? today : input.to;
  const to = parseDay(toStr, "to");
  const days = Math.round((to - from) / DAY);
  return {
    from: input.from as string,
    to: toStr as string,
    days,
    weeks_and_days: `${Math.trunc(days / 7)} weeks and ${Math.abs(days % 7)} days`,
    from_weekday: WEEKDAYS[new Date(from).getUTCDay()],
    to_weekday: WEEKDAYS[new Date(to).getUTCDay()],
    today,
  };
}

/** Rate lookups go here; the caller passes fetch (the extension's background, or Node). */
export const FRANKFURTER = "https://api.frankfurter.dev/v2";

export async function convertCurrency(input: { amount?: unknown; from?: unknown; to?: unknown; date?: unknown }, fetchFn: typeof fetch) {
  const amount = typeof input.amount === "string" ? Number(input.amount.replace(/,/g, "")) : input.amount;
  if (typeof amount !== "number" || !Number.isFinite(amount)) throw new ToolError(`"amount" must be a number, for example 1299. Got: ${JSON.stringify(input.amount)}.`);
  const code = (v: unknown, field: string) => {
    if (typeof v !== "string" || !/^[A-Za-z]{3}$/.test(v.trim())) throw new ToolError(`"${field}" must be a three-letter currency code such as INR, USD or EUR. Got: ${JSON.stringify(v)}.`);
    return v.trim().toUpperCase();
  };
  const from = code(input.from, "from");
  const to = code(input.to, "to");
  if (input.date !== undefined && input.date !== "") parseDay(input.date, "date");
  if (from === to) return { amount, from, to, rate: 1, result: amount, date: input.date ?? null };
  const url = `${FRANKFURTER}/rate/${from}/${to}${input.date ? `?date=${input.date}` : ""}`;
  let res: Response;
  try {
    res = await fetchFn(url);
  } catch {
    throw new ToolError("Couldn't reach the exchange-rate service. Try once more, or tell the user the rate isn't available right now.");
  }
  const body = (await res.json().catch(() => null)) as { rate?: number; date?: string; message?: string } | null;
  if (!res.ok || typeof body?.rate !== "number") {
    const why = body?.message ?? `status ${res.status}`;
    throw new ToolError(`No rate for ${from} to ${to}${input.date ? ` on ${input.date}` : ""} (${why}). Check both codes are real currencies; rates exist only for working days.`);
  }
  return { amount, from, to, rate: body.rate, result: Number((amount * body.rate).toFixed(2)), date: body.date ?? input.date ?? null, source: "frankfurter.dev" };
}

/** Lines of the page that contain the query (case and accents ignored), with a little context. */
export function findOnPage(input: { query?: unknown }, pageText: string) {
  const q = typeof input.query === "string" ? input.query.trim() : "";
  if (q.length < 2) throw new ToolError('find_on_page needs a "query" of at least 2 letters, for example "refund".');
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const needle = fold(q);
  const lines = pageText.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const matches: string[] = [];
  lines.forEach((line, n) => {
    if (matches.length < 6 && fold(line).includes(needle)) {
      const around = [lines[n - 1], line, lines[n + 1]].filter(Boolean).join(" | ");
      matches.push(around.length > 320 ? `${around.slice(0, 320)}…` : around);
    }
  });
  if (!matches.length) throw new ToolError(`Nothing on this page matches "${q}". Try a shorter word or another word for it.`);
  return { query: q, matches, total_lines_on_page: lines.length };
}

/** Search words leave the device: refuse personal details, and say exactly what to drop. */
export function checkSearchQuery(query: unknown): string {
  if (typeof query !== "string" || query.trim().length < 3) throw new ToolError('search_web needs a "query" of a few words, for example "IndiGo BluChip redeem flights".');
  const q = query.trim();
  if (q.length > 200) throw new ToolError("That search is too long. Use a few key words (under 200 characters).");
  const email = q.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0];
  const phoneOrAccount = q.match(/\+?\d[\d\s-]{7,}\d/)?.[0];
  // Booking and membership codes: letters and at least 3 digits mixed, 6 or more long (not "iPhone17").
  const code = q.split(/[^A-Za-z0-9]+/).find((w) => w.length >= 6 && (w.match(/\d/g)?.length ?? 0) >= 3 && /[A-Za-z]/.test(w));
  const personal = email ?? phoneOrAccount ?? code;
  if (personal) throw new ToolError(`Leave personal details out of web searches: remove "${personal}" and search for the general question.`);
  return q;
}
