import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { AiStreamEvent } from "@circle/shared/ai";
import { runAction } from "../src/ai/gateway";
import { MockProvider } from "../src/ai/mock";
import { AnthropicProvider, type Provider } from "../src/ai/providers";
import { cases, type Result } from "./cases";

/**
 * pnpm eval              → stand-in model: checks structure, voice and safety only.
 * ANTHROPIC_API_KEY=… pnpm eval → the real model: also grades answer quality (Gate B).
 * Results go to evals/results/latest.json so runs can be compared over time.
 */
const key = process.env.ANTHROPIC_API_KEY;
const { AI_BASE_URL, AI_MODEL_FAST, AI_MODEL_STRONG } = process.env;
const provider: Provider = key
  ? new AnthropicProvider(key, fetch, {
      baseUrl: AI_BASE_URL || undefined,
      models: AI_MODEL_FAST && AI_MODEL_STRONG ? { fast: AI_MODEL_FAST, strong: AI_MODEL_STRONG } : undefined,
    })
  : new MockProvider(0);
const real = provider.name !== "mock";

/** Gate B in the build plan: 90% of quality checks pass on the real model. */
const QUALITY_TARGET = 0.9;

interface Row {
  id: string;
  must: { passed: number; total: number; failed: string[] };
  quality: { passed: number; total: number; failed: string[] };
  ms: number;
  tokens?: { inputTokens: number; outputTokens: number; stopReason?: string };
  output: string;
  /** What the model actually wrote, attempt by attempt, with why it stopped. */
  attempts: { text: string; stopReason?: string }[];
}
const rows: Row[] = [];

async function run(request: (typeof cases)[number]["request"]) {
  const events: AiStreamEvent[] = [];
  const attempts: { text: string; stopReason?: string }[] = [];
  const started = Date.now();
  await runAction(request, provider, (e) => events.push(e), undefined, {
    onAttempt: (text, usage) => attempts.push({ text: text.slice(0, 4000), stopReason: usage.stopReason }),
  });
  const result: Result = { text: "" };
  let tokens: Row["tokens"];
  for (const e of events) {
    if (e.event === "delta") result.text += e.data.text;
    if (e.event === "json") result.json = e.data;
    if (e.event === "error") result.error = e.data.message;
    if (e.event === "done") tokens = e.data.usage;
  }
  return { result, ms: Date.now() - started, tokens, attempts };
}

const grade = (checks: [string, (r: Result) => boolean][] = [], r: Result) => {
  const failed = checks.filter(([, t]) => !t(r)).map(([n]) => n);
  return { passed: checks.length - failed.length, total: checks.length, failed };
};

/** EVAL_REPEAT=3 runs every case three times: real models vary, and a case should pass every time. */
const repeat = Math.max(1, Math.min(10, Number(process.env.EVAL_REPEAT ?? 1) || 1));
const runs = Array.from({ length: repeat }, (_, i) => cases.map((c) => ({ ...c, id: repeat > 1 ? `${c.id} #${i + 1}` : c.id }))).flat();

describe(`evals (${real ? "real model" : "stand-in model"}${repeat > 1 ? `, each case ${repeat} times` : ""})`, () => {
  for (const c of runs) {
    it(c.id, { timeout: 60_000 }, async () => {
      const { result, ms, tokens, attempts } = await run(c.request);
      const row: Row = {
        id: c.id,
        must: grade(c.must, result),
        quality: grade(c.quality, result),
        ms,
        tokens,
        output: result.json ? JSON.stringify(result.json) : result.error ?? result.text,
        attempts,
      };
      rows.push(row);
      expect(row.must.failed, `${c.id}\n${row.output}\nmodel wrote: ${JSON.stringify(attempts.map((a) => a.text.slice(0, 300)))}`).toEqual([]);
    });
  }

  afterAll(() => {
    const q = rows.reduce((a, r) => ({ p: a.p + r.quality.passed, t: a.t + r.quality.total }), { p: 0, t: 0 });
    const score = q.t ? q.p / q.t : 0;
    const mustFailures = rows.filter((r) => r.must.failed.length).length;
    // Gate B: 90% of quality checks, and no case failing its must checks.
    const gate = real ? score >= QUALITY_TARGET && mustFailures === 0 : null;
    const summary = {
      provider: provider.name,
      endpoint: AI_BASE_URL || "https://api.anthropic.com",
      at: new Date().toISOString(),
      cases: rows.length,
      quality: { passed: q.p, total: q.t, score: Number(score.toFixed(3)), target: QUALITY_TARGET, gateB: gate, mustFailures },
      rows,
    };
    const dir = join(import.meta.dirname, "results");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "latest.json"), JSON.stringify(summary, null, 2));
    // Keep every run too, so results can be compared over time.
    writeFileSync(join(dir, `${summary.at.replace(/[:.]/g, "-")}${real ? "" : "-stand-in"}.json`), JSON.stringify(summary, null, 2));
    console.log(
      `\n${rows.length} cases · ${mustFailures ? `${mustFailures} failed must checks` : "must checks all passed"} · quality ${q.p}/${q.t} (${Math.round(score * 100)}%)` +
        (real ? ` · Gate B ${gate ? "passed" : "not yet"}` : " · quality is only meaningful with ANTHROPIC_API_KEY set"),
    );
    for (const r of rows.filter((r) => r.quality.failed.length)) console.log(`  ${r.id}: ${r.quality.failed.join("; ")}`);
    // For anything that failed, show what the model actually wrote (first 300 characters per attempt).
    for (const r of rows.filter((r) => r.must.failed.length || r.quality.failed.length)) {
      r.attempts.forEach((a, i) => console.log(`  ${r.id} attempt ${i + 1} (${a.stopReason ?? "?"}): ${JSON.stringify(a.text.slice(0, 300))}`));
    }
  });
});
