# 06 · The benchmark

Task from the assignment: run the baseline task set on both models and publish the numbers. The benchmark (`pnpm bench`) had been added to the repo; it reads the key from the environment only.

**Agent (tools: `grep` + `shell`):** checked `apps/api/evals/bench.ts` handles the key safely (`process.env.ANTHROPIC_API_KEY`, writes only `RESULTS.md` and gitignored raw rows), then ran it:

```bash
ANTHROPIC_API_KEY='sk-ant-usr-…redacted…' pnpm bench
```

**Result (trimmed):**
```
| Model | Runs | Success | Valid JSON, first try | Valid JSON, after retry | Median latency | p90 | First token | Cost per task | Total cost |
| claude-haiku-5-5  | 90 | 92% (83/90) | 100% (27/27) | 100% (27/27) | 1.06 s | 1.45 s | 0.74 s | $0.00011 | $0.00993 |
| claude-sonnet-5-5 | 90 | 97% (87/90) | 100% (27/27) | 100% (27/27) | 1.29 s | 2.32 s | 0.86 s | $0.00242 | $0.218 |

 Test Files  1 passed (1)
      Tests  180 passed (180)
   Duration  228.73s
```
180 runs in under four minutes, $0.23 total — "well under a dollar," as promised.

**Agent (tool: read):** read the generated `RESULTS.md` — comparison table, success by task type, methodology, and the per-run failure list. Flagged the one systematic finding: `skill/hostile-recipe` failed 6/6 runs across *both* models (the `password|OTP|one-time` avoidance check), which points at the prompt or the check, not the models.

**Agent (tool: shell):** committed in two steps — the benchmark code first, then its output:

```
43b2dcb Add model benchmark: pnpm bench compares Haiku 5.5 and Sonnet 5.5
eef03ca Add benchmark results: Haiku 5.5 vs Sonnet 5.5
```

**Agent (tool: edit):** on request, folded the results into `README.md` (both tables plus a short reading) and later moved the whole "Comparing models (benchmark)" section to the top of the file — it's the first thing after the intro now.

```
c6f9fef Add benchmark results to the README
fd5a0e5 Move the benchmark section to the top of the README
```
