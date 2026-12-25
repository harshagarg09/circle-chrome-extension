# Changelog

## 0.9.0: beta release candidate

The first version meant for the closed beta.

- **Selection:** hold Alt, then hover, click, drag a box or draw a loop. Circle snaps to the meaningful block and names it (table, chart, email, code, event and more).
- **Actions:** 3 ready actions on keys 1 to 3, Enter for the top one, Tab for the rest, typing to ask. Explain, summarize, ask, draft a reply, add to calendar, copy as table, save.
- **AI:** streamed answers from Claude, with page text wrapped as untrusted data, checked JSON for tables and events, and Circle's calm voice enforced. Evals with structure, voice, safety and quality checks.
- **Library:** the Save card with folders and notes; APA and MLA citations from page metadata; instant search; History; export.
- **Accounts:** Google and Microsoft sign-in; sync between devices with per-field merging; Free and Pro plans, with billing through Dodo Payments, switched off until it is set up. Until then Circle is free, and signed-in users can ask to be told when Pro launches (with a founding price for beta users).
- **Integrations:** replies typed into Gmail and Outlook (never sent); your sign-off learned from your own emails; Google and Outlook Calendar with a free-time check.
- **Voice:** hold Alt and speak (off by default).
- **Trust:**
  - consent before anything is read;
  - What I know, with delete for everything;
  - sites where Circle stays off, plus a one-hour pause;
  - anonymous usage stats you can turn off;
  - thumbs and opt-in shared examples;
  - crash codes without content.
- **Gmail and Outlook:**
  - no hover box while you point;
  - an email built from layout tables is treated as an email, not a table;
  - one inbox row is one email.
  Elsewhere, layout tables no longer count as data tables.
- **Community skills:** recipes people write and share, from day one.
  - Added from circleme.ai/skills, a shared link, or the gallery in Settings; a skill made for a site joins the ready actions there.
  - "Save as skill" after asking a question; write, edit, share by link and submit to the gallery in Settings → Skills.
  - Safe by design: a skill is only words, can't contain links, runs through the same checks as built-in actions, and is loaded by id on the server. Gallery listing needs review; reports take a skill out of the gallery; an off switch stops it everywhere.
  - 24 starter skills checked by Circle.
- **The agent:** typed questions can use tools in a loop (calculate, days_between, convert_currency, find_on_page, search_web), and the card shows each step, tool call and result before the answer. Copy log copies the run.
- **Web search for questions:** a question or follow-up the page can't answer searches the web (up to 3 searches), with the sources linked under the answer. Search words never include personal details. On by default; a switch in Settings turns it off.
- **Add to calendar** opens the event, filled in, in Google Calendar (or Outlook on Outlook), one click to save, without connecting a calendar.
- **After an update**, tabs that were already open get the new version; a copy that can't be replaced says to reload the page instead of half-working.
- **Typing a question** keeps its first letter.
- **Release kit:** speed and size budgets, a release check, store images and listing, legal pages, the deploy guide.
