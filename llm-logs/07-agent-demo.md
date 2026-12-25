# 07 · The agent demo

Task: run Circle's new agent demo with a real key, then commit the feature.

**Agent (tool: grep):** confirmed the script exists (`package.json`: `"agent:demo": "pnpm --filter @circle/api agent:demo"` → a vitest config running `evals/agent-demo.ts`) and checked `git status` — the feature's code was in the working tree, uncommitted.

**Agent (tool: shell):**
```bash
ANTHROPIC_API_KEY='sk-ant-usr-…redacted…' pnpm agent:demo
```

**Result:**
```
 ✓ evals/agent-demo.ts (6 tests) 19121ms
   ✓ agent demo (claude-haiku-5-5) > 01-fibonacci  2450ms
   ✓ agent demo (claude-haiku-5-5) > 02-price-in-dollars  3309ms
   ✓ agent demo (claude-haiku-5-5) > 03-points-expiry  3854ms
   ✓ agent demo (claude-haiku-5-5) > 04-find-on-page  2843ms
   ✓ agent demo (claude-haiku-5-5) > 05-search-web  6662ms

 Test Files  1 passed (1)
      Tests  6 passed (6)
```
All six on the real `claude-haiku-5-5`; `05-search-web` is the slowest at 6.7 s because it actually searches the web.

**Agent (tools: `shell` + `read`):** reviewed the change set before committing — 24 files: the agent pipeline (`apps/api/src/ai/agent.ts`, `packages/shared/src/agent.ts`, endpoint changes in `app.ts`), the card and background changes on the extension side, tests on both sides plus an e2e case, docs. The untracked `agent-logs/` holds the real-model transcripts; `.gitignore` was updated to ignore only `agent-logs/stand-in/`, so the real transcripts are meant to be committed.

**Agent (tool: shell):** staged everything, scanned for secrets (`git grep --cached -l 'sk-ant'` → clean), committed and pushed:

```
b498567 Add the agent: typed questions use tools in a loop
To https://github.com/harshagarg09/circle-chrome-extension.git
   fd5a0e5..b498567  main -> main
```
Working tree clean afterwards (0 uncommitted files).
