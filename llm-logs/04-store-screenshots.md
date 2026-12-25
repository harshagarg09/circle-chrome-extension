# 04 · Store screenshots with real answers

Task: retake the Chrome Web Store screenshots with real model answers instead of the written examples from `tests/store/example-api.mjs`. Per `store/README.md`: run the real API locally, build the extension against it, run the store suite.

**Agent (tool: write):** created `apps/api/.dev.vars` (gitignored, never committed) with the key and `AUTH_DEV=1`, using the values from `.dev.vars.example`.

**Agent (tool: shell, background):** started the API and waited for its health endpoint:

```bash
pnpm dev:api        # background; then a bounded loop until /health answered
```
**Result:** `{"ok":true,"service":"circle-api","version":"0.9.0"}`

**Agent (tool: shell):** `WXT_API_URL=http://localhost:8787 pnpm build:ext` → failed on the Orb case collision (fixed first, see 03). Rebuild succeeded.

**Agent (tool: shell):** `pnpm --filter @circle/e2e store` — but pnpm resolved `store` to its own built-in package-store command and printed usage help instead. The script needs an explicit `run`: `pnpm --filter @circle/e2e run store`.

**Result:** Playwright's Chromium wasn't installed on the machine:
```
Error: browserType.launchPersistentContext: Executable doesn't exist …
Please run the following command to download new browsers: pnpm exec playwright install
```

**Agent (tool: shell):** `pnpm --filter @circle/e2e exec playwright install chromium` → Chrome for Testing 153.0.8010.12 + headless shell (182.1 MiB + 94.3 MiB). Re-ran the suite.

**Result:** the promo test passed, but the screenshot test failed — the explain action on a chart came back with `data-result-status="error"` and "That didn't work. Try again." That became the Illegal-invocation investigation (02), fixed with `fetch.bind(globalThis)`.

**Agent (tool: shell):** after the fix, the full store suite:
```
✓ 1 store/screenshots.spec.ts:25:1 › store screenshots (1280 x 800) (15.4s)
✓ 2 store/screenshots.spec.ts:116:1 › promo images (209ms)
 2 passed (16.2s)
```
All seven images in `store/` were freshly written (timestamps verified with `ls -lT`), with real `claude-haiku-5-5` answers — the README's own checklist: "Before the public listing, retake them with real answers."

The dev API kept running in the background for the user's manual Chrome testing; it was later given a 24-hour window after the first run was stopped at a 10-minute tool timeout.
