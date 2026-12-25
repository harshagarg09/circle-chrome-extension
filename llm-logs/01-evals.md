# 01 · Running the evals (Gate B)

The session's first task: run Circle's eval suite, then again against the real model with a key, then three times over to check the calendar cases were stable.

**User:** run eval command

**Agent (tool: shell):**
```bash
pnpm eval
```
**Result (trimmed):**
```
sh: vitest: command not found
WARN  Local package.json exists, but node_modules missing, did you mean to install?
```

**Agent (tool: shell):** `pnpm install` → 324 packages, lockfile up to date. Then again:

```bash
pnpm eval
```
**Result (trimmed):**
```
24 cases · must checks all passed · quality 27/41 (66%) · quality is only
meaningful with ANTHROPIC_API_KEY set
 ✓ evals/run.eval.ts (24 tests) 5ms
 Tests  24 passed (24)
```
The stand-in model answers everything; the quality score is a placeholder without a key.

**User:** export ANTHROPIC_API_KEY='sk-ant-usr-…redacted…'

**Agent (tool: shell):** ran the eval with the key in the environment (never written to any file).

**Result (trimmed):**
```
24 cases · must checks all passed · quality 35/41 (85%) · Gate B not yet
 × calendar/event-page  → "I couldn't read that clearly. Try selecting a little more."
 × calendar/relative    → same
 Tests  2 failed | 22 passed (24)
```
A second run failed two *different* calendar cases (`calendar/email`, `calendar/relative`), so the calendar extraction was flaky, not broken — the failures moved between runs.

**User:** run eval command (third time)

**Result (trimmed):** now 23/24, quality 40/41 (98%), **Gate B passed** — but `calendar/all-day` failed, and the log showed the model *refusing twice* on purpose: "It states only a deadline … The page does not provide enough information to create one." A prompt/spec disagreement, not a flake.

**User:** EVAL_REPEAT=3 pnpm eval

**Agent (tool: shell):**
```bash
ANTHROPIC_API_KEY='sk-ant-usr-…redacted…' EVAL_REPEAT=3 pnpm eval
```
**Result (trimmed):**
```
72 cases · must checks all passed · quality 123/123 (100%) · Gate B passed
 ✓ evals/run.eval.ts (72 tests) 93222ms
 Tests  72 passed (72)
```
All 24 cases held up three times in a row, including every calendar case. Gate B passed with a perfect quality score.
