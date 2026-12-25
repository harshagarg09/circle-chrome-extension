# 02 · The Illegal invocation fix

While retaking the store screenshots against the local API, every real-model answer failed with the generic "That didn't work. Try again." The API logged `POST /ai/run 200 OK` — so the failure was inside the response stream, and the gateway's catch block swallowed the real error.

**Agent (tools: `read` + `grep`):** read the `/ai/run` handler in `apps/api/src/app.ts` and the SSE handling — the 200 is just the stream's headers; the provider throws after them. The gateway maps every provider error to the same calm message.

**Agent (tool: shell):** reproduced it outside the browser, with curl:

```bash
curl -sN --max-time 60 -X POST http://localhost:8787/ai/run \
  -H "Content-Type: application/json" \
  -H "Origin: chrome-extension://abcdefghijklmnopabcdefghijklmnop" \
  -H "X-Circle-Install: 123e4567-e89b-12d3-a456-426614174000" \
  -d '{"action":"explain","selection":{"type":"chart","label":"Chart · 3 bars","text":"Sleep hours by night: 6, 7, 8. Focus scores rose each day."},"page":{"title":"Science Notes","url":"http://sciencenotes.org:4173/article.html","domain":"sciencenotes.org","headings":["Sleep and memory"]}}'
```
**Result:**
```
event: error
data: {"code":"unavailable","message":"That didn't work. Try again."}
```

**Agent (tool: edit):** since `wrangler dev` hot-reloads on save, added one temporary line to the gateway's catch block, re-ran the curl, and read the dev server's log:

```ts
console.error("[circle-debug] ai error:", err instanceof Error ? `${err.name}: ${err.message}` : String(err));
```
**Result (from the wrangler log):**
```
✘ [ERROR] [circle-debug] ai error: TypeError: Illegal invocation: function called with
incorrect `this` reference. See .../#illegal-invocation-errors for details.
```

**Agent (tools: `grep` + `read`):** found it — `apps/api/src/index.ts` passed `fetch` as a detached function into `AnthropicProvider`:

```ts
return new AnthropicProvider(env.ANTHROPIC_API_KEY, fetch, {
```
In Node (where the evals run) that's harmless. In workerd — local dev *and deployed Workers* — `fetch` must be called on the global scope. A latent production bug, not just a local one.

**Agent (tool: edit):** the fix, plus reverting the temporary debug line:

```ts
return new AnthropicProvider(env.ANTHROPIC_API_KEY, fetch.bind(globalThis), {
```

**Agent (tool: shell):** verified with the same curl — the API now streams a real answer:
```
event: delta
data: {"text":"This chart compares three nights of "}
…
event: done
data: {"model":"claude-haiku-5-5","usage":{"inputTokens":368,"outputTokens":118,…},"ms":1340}
```
Then `pnpm --filter @circle/api typecheck` → clean, and the store screenshot run passed (see 04).
