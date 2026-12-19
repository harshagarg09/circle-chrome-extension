import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, it } from "vitest";
import { jsonActions, type AiStreamEvent } from "@circle/shared/ai";
import { runAction } from "../src/ai/gateway";
import { MockProvider } from "../src/ai/mock";
import { AnthropicProvider, type Provider, type Usage } from "../src/ai/providers";
import { cases, type Result } from "./cases";

/**
 * The baseline task set (evals/cases.ts) on two models, side by side.
 *
 *   ANTHROPIC_API_KEY=… pnpm bench
 *   BENCH_MODELS=claude-haiku-5-5,claude-sonnet-5-5   which models (default: these two)
 *   BENCH_REPEAT=3                                     runs per task (default 3; models vary run to run)
 *
 * Every task runs on one model at a time, one after another, so latencies are comparable.
 * Writes RESULTS.md at the top of the repository and the raw rows to evals/results/.
 * Without a key it runs on the stand-in model, which only checks that the bench itself works.
 */
const key = process.env.ANTHROPIC_API_KEY;
const models = (process.env.BENCH_MODELS ?? "claude-haiku-5-5,claude-sonnet-5-5")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
const repeat = Math.max(1, Math.min(10, Number(process.env.BENCH_REPEAT ?? 3) || 3));
const real = Boolean(key);

/** US dollars per million tokens, from Anthropic's pricing page (prompts under 100,000 tokens). */
const PRICES: { match: RegExp; input: number; cacheWrite: number; cacheRead: number; output: number }[] = [
  { match: /haiku-5-5/, input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
  { match: /sonnet-5-5/, input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
];

function cost(model: string, u: Usage): number | null {
  const p = PRICES.find((x) => x.match.test(model));
  if (!p) return null;
  const read = u.cacheReadTokens ?? 0;
  const write = u.cacheWriteTokens ?? 0;
  const fresh = Math.max(0, u.inputTokens - read - write);
  return (fresh * p.input + write * p.cacheWrite + read * p.cacheRead + u.outputTokens * p.output) / 1e6;
}

function providerFor(model: string): Provider {
  if (!key) return new MockProvider(0);
  // One model for every task, so the comparison is that model alone.
  return new AnthropicProvider(key, fetch, { baseUrl: process.env.AI_BASE_URL || undefined, models: { fast: model, strong: model } });
}

interface Row {
  model: string;
  task: string;
  action: string;
  run: number;
  success: boolean;
  failed: string[];
  /** JSON tasks only: valid on the first answer, and after the one retry. */
  json?: { firstTry: boolean; final: boolean };
  attempts: number;
  ms: number;
  firstTokenMs?: number;
  usage: Usage;
  costUsd: number | null;
  error?: string;
}
const rows: Row[] = [];

async function runTask(model: string, c: (typeof cases)[number], run: number): Promise<Row> {
  const events: AiStreamEvent[] = [];
  const attempts: Usage[] = [];
  const started = Date.now();
  let firstTokenMs: number | undefined;
  await runAction(
    c.request,
    providerFor(model),
    (e) => {
      if (firstTokenMs === undefined && (e.event === "delta" || e.event === "json")) firstTokenMs = Date.now() - started;
      events.push(e);
    },
    undefined,
    { onAttempt: (_t, u) => attempts.push({ ...u }) },
  );
  const ms = Date.now() - started;
  const result: Result = { text: "" };
  for (const e of events) {
    if (e.event === "delta") result.text += e.data.text;
    if (e.event === "json") result.json = e.data;
    if (e.event === "error") result.error = e.data.message;
  }
  const checks = [...(c.must ?? []), ...(c.quality ?? [])];
  const failed = checks.filter(([, test]) => !test(result)).map(([name]) => name);
  // Every attempt is paid for, including a retry.
  const usage = attempts.reduce<Usage>(
    (a, u) => ({
      inputTokens: a.inputTokens + u.inputTokens,
      outputTokens: a.outputTokens + u.outputTokens,
      cacheReadTokens: (a.cacheReadTokens ?? 0) + (u.cacheReadTokens ?? 0),
      cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (u.cacheWriteTokens ?? 0),
    }),
    { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  );
  const isJson = jsonActions.includes(c.request.action);
  return {
    model,
    task: c.id,
    action: c.request.action,
    run,
    success: failed.length === 0,
    failed,
    ...(isJson ? { json: { firstTry: Boolean(result.json) && attempts.length === 1, final: Boolean(result.json) } } : {}),
    attempts: attempts.length,
    ms,
    firstTokenMs,
    usage,
    costUsd: real ? cost(model, usage) : null,
    ...(result.error ? { error: result.error } : {}),
  };
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}% (${n}/${d})` : "n/a");
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};
const secs = (ms: number) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)} s` : "n/a");
const usd = (x: number) => (x < 0.01 ? `$${x.toFixed(5)}` : `$${x.toFixed(3)}`);

function table(): string {
  const head = "| Model | Runs | Success | Valid JSON, first try | Valid JSON, after retry | Median latency | p90 latency | Median first token | Cost per task | Total cost |";
  const line = "|---|---|---|---|---|---|---|---|---|---|";
  const body = models.map((m) => {
    const r = rows.filter((x) => x.model === m);
    const j = r.filter((x) => x.json);
    const costs = r.map((x) => x.costUsd).filter((x): x is number => x !== null);
    const total = costs.reduce((a, b) => a + b, 0);
    const firstTokens = r.map((x) => x.firstTokenMs).filter((x): x is number => x !== undefined);
    return [
      m,
      r.length,
      pct(r.filter((x) => x.success).length, r.length),
      pct(j.filter((x) => x.json!.firstTry).length, j.length),
      pct(j.filter((x) => x.json!.final).length, j.length),
      secs(quantile(r.map((x) => x.ms), 0.5)),
      secs(quantile(r.map((x) => x.ms), 0.9)),
      secs(quantile(firstTokens, 0.5)),
      costs.length === r.length && r.length ? usd(total / r.length) : "n/a",
      costs.length === r.length && r.length ? usd(total) : "n/a",
    ].join(" | ");
  });
  return [head, line, ...body.map((b) => `| ${b} |`)].join("\n");
}

function byAction(): string {
  const actions = [...new Set(rows.map((r) => r.action))];
  const head = `| Task type | ${models.join(" | ")} |`;
  const line = `|---|${models.map(() => "---").join("|")}|`;
  const body = actions.map((a) => `| ${a} | ${models.map((m) => {
    const r = rows.filter((x) => x.model === m && x.action === a);
    return pct(r.filter((x) => x.success).length, r.length);
  }).join(" | ")} |`);
  return [head, line, ...body].join("\n");
}

function report(at: string): string {
  const failures = rows.filter((r) => !r.success);
  return `# Circle: model comparison

${real ? "" : "> Stand-in model run: this only shows the bench works. Run it with `ANTHROPIC_API_KEY` set for real results.\n\n"}Run on ${at.slice(0, 10)}: ${new Set(rows.map((r) => r.task)).size} tasks × ${repeat} ${repeat === 1 ? "run" : "runs"} on each model, through Circle's own server code (\`runAction\`), with streaming on.

${table()}

## Success by task type

${byAction()}

## How each number is measured

- **Tasks:** the baseline set in \`apps/api/evals/cases.ts\`: explaining charts and code, summaries, questions, email replies, tables, calendar events, community skills, and prompt-injection attempts. Each task has fixed checks (format, length, facts it must contain, things it must not say).
- **Success:** every check of the task passed on that run.
- **Valid JSON:** for tasks whose answer must be JSON (tables and calendar events). Every reply is checked against its schema (zod, in \`packages/shared/src/ai.ts\`). If it fails, Circle retries once and tells the model what was wrong (the schema error). "First try" counts replies valid without the retry; "after retry" counts replies valid in the end.
- **Latency:** from sending the request to the last word, on the server, one task at a time. **First token** is when the first words (or the JSON) reached the user.
- **Cost:** the tokens each run used, including any retry, at Anthropic's list prices: Haiku 5.5 $0.10 input / $0.50 output, Sonnet 5.5 $2 / $10 per million tokens, with cached prompt reads at a tenth of the input price.

${failures.length ? `## Failed runs\n\n${failures.slice(0, 40).map((f) => `- ${f.model} · ${f.task} (run ${f.run}): ${f.error ?? f.failed.join("; ")}`).join("\n")}\n` : ""}`;
}

describe(`bench: ${models.join(" vs ")}${real ? "" : " (stand-in model)"}`, () => {
  for (const model of models) {
    for (let run = 1; run <= repeat; run++) {
      for (const c of cases) {
        it(`${model} · ${c.id} · run ${run}`, { timeout: 120_000 }, async () => {
          rows.push(await runTask(model, c, run));
        });
      }
    }
  }

  afterAll(() => {
    const at = new Date().toISOString();
    const dir = join(import.meta.dirname, "results");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `bench-${at.replace(/[:.]/g, "-")}${real ? "" : "-stand-in"}.json`), JSON.stringify({ at, models, repeat, rows }, null, 2));
    const md = report(at);
    // The stand-in run never overwrites real results.
    writeFileSync(join(import.meta.dirname, real ? "../../../RESULTS.md" : "results/RESULTS-stand-in.md"), md);
    console.log(`\n${table()}\n`);
  });
});
