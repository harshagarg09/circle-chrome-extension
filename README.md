# Circle

Circle anything on a web page and get it done. Hold Alt, point, box or loop around anything, and pick one of 3 ready actions.

This monorepo holds everything: the Chrome extension, the API (a Cloudflare Worker), the circleme.ai website and the tests.

## The agent: questions that need tools

When you type a question about what you circled, Circle runs an agent instead of answering in one go. It can call tools in a loop, and the card shows every step: what the model is checking, each tool call with its input, each result (or error), then the answer. **Copy log** copies the whole run as Markdown.

| Tool | What it does | Runs in |
|---|---|---|
| `calculate` | Exact math with a small parser (no `eval`): `+ - * / % ^`, `exp`, `ln`, `sqrt`, `round`, `sum`, `fib(n)`… | the page |
| `days_between` | Days between two dates, with weekdays (deadlines, expiry dates) | the page |
| `convert_currency` | Money at the official reference rate, today or on a date, from frankfurter.dev | the background |
| `find_on_page` | Searches the whole page, not only the selection | the page |
| `search_web` | A short answer from the web with sources; refuses searches with personal details | Circle's server |

How it works (kept small on purpose):

- **The loop** is `runAgent` in `packages/shared/src/agent.ts`. Each step sends the whole conversation so far (the question, every model reply, every tool call and result) and gets the next reply, up to 6 steps.
- **One step** is `POST /ai/agent` (`apps/api/src/ai/agent.ts`): the server writes the prompt and the tool schemas, calls Claude Haiku 5.5 with them, and streams the reply back. The extension can only send back the model's own replies and tool results, nothing else. A question counts as one answer, however many steps it takes.
- **Tools** live in `packages/shared/src/agent.ts`, each with a name, a JSON schema and errors that tell the model how to fix its call (`Unknown function "sin". Use one of: exp, ln…`, `remove "014671425" and search for the general question`).
- **Logs:** `ANTHROPIC_API_KEY=… pnpm agent:demo` runs five real-life examples through the same prompt, tools and loop, and writes each run to `agent-logs/`, with an index of the tools each example used.

## Comparing models (benchmark)

```bash
ANTHROPIC_API_KEY=… pnpm bench          # Haiku 5.5 vs Sonnet 5.5, every task 3 times
BENCH_MODELS=claude-haiku-5-5,claude-sonnet-5-5 BENCH_REPEAT=5 ANTHROPIC_API_KEY=… pnpm bench
```

Runs the baseline task set (`apps/api/evals/cases.ts`) through the real server code on each model, one task at a time, and writes `RESULTS.md`: success rate, valid-JSON rate (first try and after the one retry), latency and cost. Raw rows go to `apps/api/evals/results/`. Without a key it runs on the stand-in model and writes `evals/results/RESULTS-stand-in.md` instead, so it never overwrites real results.

### Results (run on 2026-12-19)

30 tasks × 3 runs per model, 90 runs each, through `runAction` with streaming on. Total cost of the run: $0.23.

| Model | Runs | Success | Valid JSON, first try | Valid JSON, after retry | Median latency | p90 latency | Median first token | Cost per task | Total cost |
|---|---|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 | 90 | 92% (83/90) | 100% (27/27) | 100% (27/27) | 1.06 s | 1.45 s | 0.74 s | $0.00011 | $0.00993 |
| claude-sonnet-5-5 | 90 | 97% (87/90) | 100% (27/27) | 100% (27/27) | 1.29 s | 2.32 s | 0.86 s | $0.00242 | $0.218 |

Success by task type:

| Task type | claude-haiku-5-5 | claude-sonnet-5-5 |
|---|---|---|
| summarize | 100% (12/12) | 100% (12/12) |
| explain | 92% (11/12) | 100% (12/12) |
| ask | 79% (19/24) | 88% (21/24) |
| draft-reply | 100% (15/15) | 100% (15/15) |
| add-to-calendar | 92% (11/12) | 100% (12/12) |
| copy-table | 100% (15/15) | 100% (15/15) |

Both models return schema-valid JSON every time, with and without the retry. Haiku is the main model: about 22 times cheaper and faster, at 92% success; Sonnet holds the edge on questions and explanations, which is where the gateway routes to it (long pages, charts and follow-ups). Every failed run and its reason is listed in [RESULTS.md](RESULTS.md).

## Build status by phase

| Phase | What it delivers | Status |
| --- | --- | --- |
| 0. Foundations | Monorepo, extension shell, API with waitlist, database schema, website, CI, tests | Done |
| 1. Selection engine | Alt overlay, hover hug, click, box and loop selection, snapping, type detection, character | Done |
| 2. Actions and AI | 3 ready actions, result card, model gateway, Summarize, Explain, Ask, Copy as table, reply drafts (copy), calendar files (.ics), evals | Done |
| 3. Library and accounts | Save card, Library side panel, folders, notes, APA and MLA citations, History, sign-in, sync, plans and billing, export and delete | Done |
| 4. Integrations and trust | Replies into Gmail and Outlook, sign-off learning, Google and Outlook Calendar with free time, voice, consent onboarding, What I know, usage stats, thumbs and shared examples | Done |
| 5. Release kit | Speed and size budgets, crash codes, release check, store images and listing, privacy, Limited Use and terms pages, deploy guide | Done |

## What's where

```text
apps/
  extension/   Chrome extension (WXT, Manifest V3, React for pages)
  api/         Cloudflare Worker (Hono) + Drizzle schema for Postgres (Neon)
  web/         circleme.ai landing page and waitlist (static)
packages/
  shared/      Types, brand palette, action ids, API schemas, telemetry events
tests/
  pages/       Saved test pages served locally
  e2e/         Playwright tests that load the real extension in Chromium
```

## Requirements

- Node 20 or newer, and pnpm 10 (`npm install -g pnpm`)
- For icon generation only: Python 3 with `pip install playwright` and `playwright install chromium`

## Run it locally

```bash
pnpm install

# Extension: builds to apps/extension/.output/chrome-mv3
pnpm build:ext
```

To try the AI actions and sign-in against your local API, build with `WXT_API_URL=http://localhost:8787 WXT_AUTH_DEV=1 pnpm build:ext` (the default API is `https://api.circleme.ai`). `WXT_AUTH_DEV=1` adds a developer sign-in (just an email) to the Library; the local API accepts it because `pnpm dev:api` runs with `AUTH_DEV=1`. Never ship a build with it.

Load it in Chrome: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick `apps/extension/.output/chrome-mv3`. The welcome page opens; the toolbar icon opens the Library side panel. For live reloading while you code, run `pnpm dev:ext` instead.

```bash
# API on http://localhost:8787 (waitlist kept in memory without a database).
# AI answers come from a stand-in model until you add a key:
#   cp apps/api/.dev.vars.example apps/api/.dev.vars   and paste ANTHROPIC_API_KEY
pnpm dev:api        # add AUTH_DEV=1 to apps/api/.dev.vars for developer sign-in

# Website on http://localhost:5173
cd apps/web && node serve.mjs
```

The website points at `https://api.circleme.ai`; for local testing change the `circle-api` meta tag in `apps/web/index.html` to `http://localhost:8787`, or build with `CIRCLE_API_URL=http://localhost:8787 pnpm --filter @circle/web build`.

## Tests

```bash
pnpm test        # unit tests: shared, API, extension, website
pnpm typecheck   # TypeScript across the workspace
pnpm e2e         # builds the extension, then runs Playwright against it
pnpm eval        # AI evals; set ANTHROPIC_API_KEY to grade answer quality (Gate B)
pnpm budgets     # size budgets for the built extension
pnpm preflight   # release check for a store build
```

Every browser-test profile gives consent the way a user would (the trust suite also checks what happens before consent). The browser suites start the API locally with the stand-in model and developer sign-in, so build the extension with `WXT_API_URL=http://localhost:8787 WXT_AUTH_DEV=1` first (`pnpm e2e` does this). The Library suite runs two separate browser profiles signed in to one account to check that saves, note edits and deletes sync both ways.

The API's database code runs against a real Postgres in the unit tests (PGlite, in-process), with the generated migrations, and the same checks run against the in-memory store used for local development.

The evals in `apps/api/evals/cases.ts` hold graded examples per action. Every run checks structure, voice and safety (including planted "ignore your instructions" text); with a key it also grades answer quality and writes `apps/api/evals/results/latest.json`. Add a case whenever a user reports a bad answer.

The selection suite measures **Gate A** on the annotated pages in `tests/pages/` (every element with `data-expect` names the block and type Circle should pick). Add a page there whenever users report a site where Circle picks the wrong block.

The end-to-end tests map every hostname to the local test-page server, so they can visit realistic domains (for example a bank, to check that Circle closes its eyes there).

## Testing real answers through OpenCode (your computer only)

Production talks to Anthropic directly. For your own testing, the API and the evals can instead use another endpoint that speaks Anthropic's API, such as OpenCode Go. This is used only when `AUTH_DEV=1`, so it can never switch on in production. Keys stay in your shell or in `apps/api/.dev.vars`, which is never committed.

```bash
# 1. Find the model ids (look for Claude Haiku 5.5)
curl -s https://opencode.ai/inference/go/v1/models | grep -i haiku

# 2. Run the evals against it (Gate B)
export ANTHROPIC_API_KEY='<your OpenCode key>'
export AI_BASE_URL=https://opencode.ai/inference/go/anthropic
export AI_MODEL_FAST='<Claude Haiku 5.5 id>' AI_MODEL_STRONG='<Claude Haiku 5.5 id>'
pnpm eval

# 3. Try the extension with real answers
#    put the same four values plus AUTH_DEV=1 in apps/api/.dev.vars, then:
pnpm dev:api
WXT_API_URL=http://localhost:8787 WXT_AUTH_DEV=1 pnpm build:ext   # load apps/extension/.output/chrome-mv3

# 4. Retake the store screenshots with real answers (see store/README.md)
WXT_API_URL=http://localhost:8787 pnpm build:ext && pnpm --filter @circle/e2e store
```

OpenCode Go has Claude Haiku 5.5 but not Sonnet, so these runs use Haiku for everything. Production uses Sonnet for long pages, charts and follow-ups, so treat the results as a slightly conservative check. Use test pages and your own content: OpenCode's terms allow only your own internal use, and Haiku requests there are kept for 30 days.

## Deploying

See **[DEPLOY.md](DEPLOY.md)**: every account, key and command from an empty setup to the closed beta, plus the smoke test and how to release updates. Before a store upload:

```bash
WXT_API_URL=https://api.circleme.ai WXT_GOOGLE_CLIENT_ID=… WXT_MICROSOFT_CLIENT_ID=… WXT_POSTHOG_KEY=… pnpm zip:ext
pnpm preflight   # refuses developer sign-in, localhost, eval, extra permissions or oversized bundles
```

Store images are in `store/` (see `store/README.md`); the listing text is in the Circle: Chrome Web Store listing kit doc. `CHANGELOG.md` records each release.

## How selection works (phase 1)

- `entrypoints/content.ts` is the 5 KB loader on every page. On the first Alt press it asks the background to inject `overlay.js` (53 KB, 18 KB compressed), so normal browsing never pays for it.
- `src/overlay/snap.ts` climbs from the element under the pointer to the nearest meaningful block: tables over cells, figures over images and charts, whole message bodies on Gmail and Outlook, cards over the text inside them, prices on their own.
- `src/overlay/collect.ts` and `geometry.ts` turn a dragged box (blocks at least 60% inside) or a drawn loop (centre inside and at least 60% covered) into blocks.
- `src/overlay/detect.ts` names the selection: table, chart, image, code, form, email, price, address, event or text, with a short label such as "Table · 5 rows".
- `src/overlay/ui.ts` draws everything in a closed shadow root in the browser's top layer, so the page never moves.

## How actions work (phase 2)

- `src/actions/rank.ts` picks the 3 ready actions from the selection type, what's in it (a date, a long text) and the site, then learns from what this person picks.
- `src/actions/session.ts` shows the card beside the selection and handles keys: 1, 2, 3, Enter for the top action, Tab for the rest, S to save, and typing to ask.
- Tables and plain text copy on the device with no AI call. Charts and images send a cropped screenshot of just the selection.
- The background (`src/background/ai.ts`) streams answers from `POST /ai/run`. The API (`apps/api/src/ai/`) picks the fast or strong model, wraps page text as untrusted data, validates JSON answers, and enforces Circle's calm voice.
- Only visible text is sent (`src/context/visible.ts`), so hidden "instructions" planted in a page never reach the model.
- Draft a reply never sends: it copies the draft for you to paste. Add to calendar downloads a standard .ics file. Phase 4 adds direct Gmail, Outlook and Google Calendar.

## How web search works

- Only for questions the user types (and their follow-ups), when "Search the web" is on in Settings (`webSearch`, on by default). The extension sends `web: true`; `canSearch` in `apps/api/src/ai/prompts.ts` decides, and skills never search.
- The API adds Anthropic's server-side `web_search` tool (basic version, at most 3 searches, the user's time zone) and the rules in `WEB_RULES`: answer from the page first, and never put names, emails, phone numbers or account, membership or booking numbers in search words.
- The stream gains two events: `status` (searching) and `sources` (cited pages, at most 5, http(s) only), shown as links under the answer. A lead-in written before a search is dropped.
- An endpoint without server tools (a testing gateway) gets the same request without the tool. The stand-in model fakes one search on follow-ups.

## How community skills work

- **A skill is a recipe, not code** (`packages/shared/src/skills.ts`): a name, a plain-words instruction, what it makes (an answer, a draft, a table or an event), the sites and kinds of selection it's for, and at most one question to ask first. Chrome bans running code fetched from a server, and a recipe can only steer the same pipelines as the built-in actions.
- **The server loads the words.** The extension sends only `skillId` with `POST /ai/run`; the API reads the recipe from the database (`apps/api/src/skills.ts`), refuses turned-off skills, and puts the words in a `<skill>` block that the prompt treats as a task description, never as rules. Links are rejected in a skill's words.
- **Matching** (`skillMatches` in `skill-match.ts`, kept zod-free so the overlay stays small): a skill made for this site takes ready slot 3; skills for any site wait under More. Installed skills live in `chrome.storage.local` (`src/library/skills-store.ts`), so the card reads them without waking the service worker.
- **Sharing:** every skill has a link (`circleme.ai/skill?id=…`) that shows its exact words. The script on circleme.ai (`entrypoints/skill-install.content.ts`) handles `data-circle-skill` buttons by id, so a page can't hand Circle a recipe of its own.
- **Moderation:** the gallery lists a skill only after review; installs and reports count once per install id; 5 reports unlist it; an admin off switch stops it everywhere, and the daily refresh removes it from devices.

## How the Library works (phase 3)

- **On the device first.** Saved items, folders and History live in IndexedDB (`src/library/db.ts`, Dexie) in the extension's own storage, which pages can't read. The Library works offline and searches instantly (MiniSearch).
- **Save with S** opens the Save card: pick a folder with the arrow keys or make a new one, type a note, press Enter. A citation comes from the page's metadata (`src/context/meta.ts`: scholarly tags, Open Graph, JSON-LD) and is formatted in APA 7 and MLA 9 (`packages/shared/src/cite.ts`).
- **The side panel** (`entrypoints/sidepanel/App.tsx`) shows folders, notes you can edit in place, citations to copy one by one or as a bibliography, and History with delete. Free has 3 folders and 30 days of history; Pro has no limits on either.
- **Sync** (`src/library/sync.ts`, `packages/shared/src/sync.ts`): every record keeps the time each field was last edited. Devices upload changes, then download what changed since their last visit, and merging keeps the latest edit of each field, so a note edited on one laptop and a folder change made on another both survive. Deleting is a field too, so Undo works across devices. The server keeps one `sync_records` table for all kinds (in place of separate folder, item and history tables), which is what lets it merge field by field.
- **Sign-in** uses Google or Microsoft through `chrome.identity`; the API checks the ID token (signature, audience, issuer and a one-time nonce) and issues a one-hour access token and a refresh token that changes on every use. Signing out keeps the Library on the device.
- **Plans:** the API counts answers per day in the user's own time zone (25 on Free, 500 on Pro as fair use). Pro comes from the payment provider's signed webhook; the account is found from a signed reference passed through checkout, so no email or name goes into the checkout link.
- **Your data:** export the Library as JSON from the side panel at any time; deleting the account removes it and everything synced from the server at once.

## How trust and integrations work (phase 4)

- **Consent first.** Nothing is read until the user presses Sounds good on the welcome page (`entrypoints/welcome`). Holding Alt before that opens the welcome page, at most twice a day. The settings live in `src/settings.ts`.
- **What I know** (`entrypoints/settings`, also the extension's options page) shows:
  - recent activity;
  - what Circle learned, with delete and an off switch;
  - where Circle closes its eyes: the built-in list plus sites the user adds, synced;
  - pause for an hour, export, delete everything;
  - usage stats, with the last 20 shown exactly as sent;
  - connected calendars, with Disconnect.
- **Replies into webmail** (`src/adapters/mail.ts`): "Put in Gmail" (or Outlook) opens the reply box and types the draft above the signature, using the editor's own insert so undo works. If the reply box can't be found, or more than one draft is open, Circle copies the draft instead. It never inserts into the wrong place and never sends.
- **Sign-off learning:** when you ask for a reply in Gmail, Circle reads the messages you wrote in that thread and learns your closing and name. It learns only if one sign-off is used in most of them. A fact you delete is never learned again.
- **Calendar** (`apps/api/src/integrations/`):
  - The first Add to calendar after sign-in offers to connect Google or Outlook Calendar, using authorization codes with PKCE and the narrowest scopes.
  - Only an encrypted refresh token is kept (AES-GCM).
  - Circle shows the day around the event with busy times (no titles), then adds the event on Enter with a 15-minute reminder.
  - Without a connection, the .ics download still works.
- **Voice** (`src/voice/voice.ts`, `entrypoints/offscreen`): off by default; turned on in Actions and shortcuts, which asks Chrome for the microphone once. Hold Alt still over something for 0.7 s and speak; let go of Alt to ask about it, or press Esc to cancel. Speech recognition runs in an offscreen document, and the microphone is on only while Alt is held.
- **Usage stats** (`src/background/telemetry.ts`): only the events and properties listed in `packages/shared/src/events.ts` get through. Domains are reduced to a hostname, and nothing else from the page is ever included. Turning it off also drops anything not yet sent.
- **Thumbs and shared examples:** thumbs-down offers "Share this example?", showing exactly what would be sent. Only Share sends it (`POST /feedback/example`), stored encrypted and deleted after 90 days by the daily job.

## Rules the code follows

- Circle's voice: short, calm, no emoji, no exclamation marks (tested in `packages/shared` and the website).
- Telemetry may never carry page text, titles or full URLs, only the domain (enforced by a test).
- Circle never runs on banking, password manager, account-security, payment or health sites (`apps/extension/src/config.ts`).
- Never brand the product "Circle AI".
