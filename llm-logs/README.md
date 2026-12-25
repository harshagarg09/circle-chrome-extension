# LLM logs

How this repository was built with an LLM coding agent: a copy-paste of the conversation, the agent's tool calls, and their results, for the seven pieces of work below. Long results are trimmed (marked with …); the only change to any pasted text is the Anthropic API key, which is redacted everywhere and never committed.

The agent is GLM-5.3 running in OpenCode. Its tools:

- `shell` — runs commands (foreground, or in the background for long-running servers)
- `read` / `write` / `edit` — reads files, creates them, and makes targeted replacements
- `glob` / `grep` — finds files by name and code by content
- `question` — asks the human for a decision when the work needs one

| Example | What happened | Tools the agent used |
|---|---|---|
| [01 · Running the evals](01-evals.md) | Gate B: stand-in run, real-model run, then ×3 repeats | `shell` |
| [02 · The Illegal invocation fix](02-illegal-invocation.md) | Real-model calls failed inside wrangler; traced to a detached `fetch`, fixed one line | `shell`, `read`, `grep`, `edit` (a temporary debug log, the fix, and the revert) |
| [03 · The Orb case-collision fix](03-orb-case-collision.md) | The macOS build broke on `Orb.tsx` vs `orb.ts`; renamed the helper | `shell`, `read`, `grep`, `edit` |
| [04 · Store screenshots with real answers](04-store-screenshots.md) | Real-API store images, Playwright browser setup | `shell` (including a background dev server), `write`, `read`, `grep`, `edit` |
| [05 · Uploading to GitHub](05-git-upload.md) | git init, GitHub CLI login, and a push that took four tries | `shell`, `read`, `edit`, `question` |
| [06 · The benchmark](06-benchmark.md) | `pnpm bench` on both models, RESULTS.md, README | `shell`, `read`, `edit` |
| [07 · The agent demo](07-agent-demo.md) | `pnpm agent:demo` with a real key, then committing the feature | `shell`, `grep` |

For which tools Circle's own agent used on the five demo questions (`calculate`, `days_between`, `convert_currency`, `find_on_page`, `search_web`), see [agent-logs/README.md](../agent-logs/README.md); those logs are the product's runs, these are the development's.
