# Deploying Circle

From an empty set of accounts to a closed beta on the Chrome Web Store. Do the steps in order: some produce values that later steps need (marked **→ keep**). Allow about two weeks of calendar time, mostly waiting for Google's reviews. The hands-on work is a day or two.

## 0. Accounts you need

| Service | What for | Cost to start |
| --- | --- | --- |
| Cloudflare | DNS for circleme.ai, the API (Workers), the website (Pages) | Free; Workers Paid ($5 a month) once traffic grows |
| Neon | Postgres database | Free tier |
| Anthropic | The AI (Claude API key) | Pay as you go; set a monthly spend limit |
| Google Cloud | Google sign-in and Google Calendar | Free |
| Microsoft Entra | Microsoft sign-in and Outlook Calendar | Free |
| Dodo Payments | Selling Pro (merchant of record: handles tax). Optional: leave unset and Circle runs Free only | 4% + 40¢ a sale (check the current price) |
| PostHog | Anonymous usage stats | Free tier |
| Chrome Web Store | Publishing the extension | One-time developer registration fee |
| GitHub | Code, CI and releases | Free |

Use a shared password manager for every key below. Never paste one into chat, a ticket or the code.

## 1. Domain

1. Add circleme.ai to Cloudflare and switch the registrar's nameservers to Cloudflare's.
2. Nothing else yet: the API and website routes come in steps 8 and 10.

## 2. Database

1. In Neon, create a project in the region closest to most users (for students in India: Singapore).
2. Copy the pooled connection string. **→ keep as `DATABASE_URL`**
3. Create the tables:
   ```bash
   cd apps/api
   DATABASE_URL='postgres://…' npx drizzle-kit migrate
   ```
   The migrations are in `apps/api/drizzle/`. Run this again after every release that adds one.

## 3. Generate the two server keys

```bash
openssl rand -base64 48   # → keep as SESSION_SECRET (signs sign-in tokens)
openssl rand -base64 32   # → keep as INTEGRATIONS_KEY (encrypts calendar tokens and shared examples)
```

Back up `INTEGRATIONS_KEY` somewhere safe and separate. If it's lost, connected calendars stop working and users have to connect them again.

## 4. Reserve the extension's ID

Sign-in redirects go to `https://<extension-id>.chromiumapp.org/`, so the store ID is needed before the OAuth setup.

1. Register as a Chrome Web Store developer (use a company Google account, not a personal one).
2. Build any version (`pnpm zip:ext`), choose **Add new item** and upload the zip. Don't submit it: a draft is enough to get the ID. **→ keep the 32-letter ID**
3. Optional but useful: on the item's **Package** tab, copy the public key and add it to `apps/extension/wxt.config.ts` as `manifest.key`. Local builds then get the same ID, so sign-in works in development too.

## 5. Google sign-in and Calendar

In Google Cloud, create a project named Circle.

1. **OAuth consent screen:** External; app name Circle; support email; logo (the orb); home page https://circleme.ai; privacy policy https://circleme.ai/privacy.html; terms https://circleme.ai/terms.html; authorised domain circleme.ai.
2. **Scopes:** `openid`, `email`, `profile`, `.../auth/calendar.freebusy`, `.../auth/calendar.events`.
3. **Credentials → OAuth client ID:** type *Web application*. Authorised redirect URI: `https://<extension-id>.chromiumapp.org/`. **→ keep the client ID and client secret**
4. **Enable** the Google Calendar API.
5. **Verification:** the calendar scopes are sensitive, so publishing needs Google's verification (typically 3 to 5 business days). Submit it with:
   - a short screen recording: install, sign in, circle a date, Connect Google Calendar, the consent screen, the event appearing;
   - the Limited Use page https://circleme.ai/limited-use.html.

   Set the publishing status to **In production**. Until verification is approved, people who connect Google Calendar see Google's "unverified app" warning, and the number of users who can grant those scopes is capped. Sign-in with name and email isn't affected.

## 6. Microsoft sign-in and Outlook Calendar

In the Microsoft Entra admin centre → App registrations → New registration:

1. Name Circle; supported accounts: *Accounts in any organizational directory and personal Microsoft accounts*.
2. Redirect URI: platform *Web*, `https://<extension-id>.chromiumapp.org/`. Under Authentication, tick **ID tokens**.
3. **Certificates & secrets → New client secret** (24 months; put a renewal reminder in your calendar). **→ keep the application (client) ID and the secret value**
4. **API permissions:** Microsoft Graph delegated `openid`, `email`, `offline_access`, `Calendars.ReadWrite`.
5. Recommended: complete **publisher verification** (needs a Microsoft Partner ID), so users see a verified publisher on the consent screen.

## 7. Anthropic

1. Create an API key for Circle. **→ keep as `ANTHROPIC_API_KEY`**
2. Set a monthly spend limit, about 1.5 times the cost estimate in the build plan for your expected users.
3. Run the evals against the real model before the beta. Gate B needs 90% of quality checks passing:
   ```bash
   ANTHROPIC_API_KEY=… pnpm eval
   ```

## 8. The API (Cloudflare Worker)

```bash
cd apps/api
npx wrangler login
npx wrangler secret put DATABASE_URL
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put SESSION_SECRET
npx wrangler secret put INTEGRATIONS_KEY
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put MICROSOFT_CLIENT_SECRET
npx wrangler secret put BILLING_WEBHOOK_SECRET   # only once you sell Pro (step 9)
npx wrangler secret put DODO_API_KEY             # only once you sell Pro (step 9)
npx wrangler secret put ADMIN_TOKEN              # for reviewing skills; at least 24 random characters
```

In `wrangler.toml` under `[vars]`:
- Set `GOOGLE_CLIENT_ID` and `MICROSOFT_CLIENT_ID`. Set `BILLING_PROVIDER` only once you sell Pro (step 9).
- Remove `http://localhost:5173` from `ALLOWED_ORIGINS`, and make sure it has `https://circleme.ai` and `https://www.circleme.ai` (the skill gallery reads from the API).

Never set `AUTH_DEV` or `AI_PROVIDER` in production.

```bash
npx wrangler deploy
```

Then in Cloudflare → Workers → circle-api → Settings → Domains & Routes, add the custom domain `api.circleme.ai`. Check it:

```bash
curl https://api.circleme.ai/health    # {"ok":true,"service":"circle-api","version":"0.9.0"}
```

Then put the starter skills in the gallery (safe to run again; it only adds what's missing):

```bash
curl -X POST https://api.circleme.ai/admin/skills/seed -H "Authorization: Bearer $ADMIN_TOKEN"
```

**Reviewing skills.** Skills submitted to the gallery wait for review; skills shared by link work without it. Check the queue every day or two:

```bash
curl https://api.circleme.ai/admin/skills/pending -H "Authorization: Bearer $ADMIN_TOKEN"
# accept (add "verified": true for ones you tested) or reject:
curl -X POST https://api.circleme.ai/admin/skills/sk_…/review -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"verdict":"listed"}'
# the off switch: stops a skill everywhere at once, including shared links and copies people already added
curl -X POST https://api.circleme.ai/admin/skills/sk_…/disable -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"disabled":true}'
```

A gallery skill reported by 5 different people leaves the gallery until you look at it again. Accept a skill only if its words do what its name says and ask for nothing personal.

The daily clean-up (Free history after 30 days, shared examples after 90) runs from the cron trigger in `wrangler.toml`; see its runs under the Worker's **Logs**.

## 9. Billing (optional: skip it to launch Free only)

**Without billing.** Leave `BILLING_PROVIDER` unset. Circle runs Free only: instead of Go Pro, signed-in users see **Notify me when Pro launches**. Each tap sets `users.pro_notify_at`, and the `pro_notify` event counts taps in PostHog. When you launch Pro, email the people who asked:

```sql
select email from users where pro_notify_at is not null order by pro_notify_at;
```

**With Dodo Payments.** Sign up at dodopayments.com as an **Individual** (no registered company needed). Verification is three forms in order: product information, an ID check with a selfie, then your bank account, in your own name. Dodo says most reviews finish within 72 hours. Until you're verified, test mode works but live payments don't.

1. In **test mode**, create the product **Circle Pro**: a subscription at $5 a month. Copy its product id (`pdt_…`).
2. **Developer → API Keys:** create a key.
3. **Developer → Webhooks:** add `https://api.circleme.ai/billing/webhook` and subscribe to `payment.succeeded` and every `subscription.*` event. Copy its signing secret (`whsec_…`).
4. Set them on the API (step 8):

   ```bash
   cd apps/api
   npx wrangler secret put DODO_API_KEY
   npx wrangler secret put BILLING_WEBHOOK_SECRET
   ```

   and under `[vars]` in `wrangler.toml`: `BILLING_PROVIDER = "dodo"`, `DODO_PRODUCT_ID = "pdt_…"`, `DODO_ENVIRONMENT = "test_mode"`. Deploy.
5. Sign in to Circle, choose **Go Pro** and pay with one of Dodo's test cards. Within a few seconds the Library should show Pro and the usage limit 500. Cancel it from Dodo's dashboard: it should stay Pro until the paid period ends.
6. Once Dodo has verified you, repeat steps 1 to 4 in **live mode** (live keys, live product, live webhook secret), set `DODO_ENVIRONMENT = "live_mode"` and deploy.
7. Email the people who asked to hear when Pro launches (the query above), with the founding price as a Dodo discount code.

Circle needs nothing else from the website for checkout: Go Pro opens Dodo's checkout directly, and Dodo sends people back to `circleme.ai/pro?paid=1`.

## 10. The website (Cloudflare Pages)

```bash
cd apps/web
RELEASE=1 \
CIRCLE_API_URL=https://api.circleme.ai \
COMPANY_NAME='…' COMPANY_ADDRESS='…' CONTACT_EMAIL='privacy@circleme.ai' \
EFFECTIVE_DATE='…' GOVERNING_LAW='…' \
node build.mjs
npx wrangler pages deploy dist --project-name circle-web
```

`RELEASE=1` refuses to build while the legal pages still have placeholders. Attach circleme.ai and www.circleme.ai to the Pages project. Make sure the contact address receives mail.

**Before launch, have a lawyer review** the privacy policy, terms and Limited Use page:
- the 18-and-over age rule (India's data protection law treats under-18s as children who need a parent's consent);
- the governing law;
- data transfers, if the database is outside the users' country;
- the Circle trademark.

## 11. Usage stats (PostHog)

1. Create a project; pick EU hosting if most users are in Europe. **→ keep the project API key (`phc_…`)**
2. The extension sends events to `https://us.i.posthog.com` by default. For EU hosting, build with `WXT_POSTHOG_HOST=https://eu.i.posthog.com`.
3. Set data retention to 13 months, as the privacy policy says.
4. Build the dashboard from "Learning from users" in the build plan: top-action pick rate, Undo and reselect rate by action and domain, first-word time, crash codes, week-2 retention.

## 12. The store build

```bash
WXT_API_URL=https://api.circleme.ai \
WXT_GOOGLE_CLIENT_ID='…apps.googleusercontent.com' \
WXT_MICROSOFT_CLIENT_ID='…' \
WXT_POSTHOG_KEY='phc_…' \
pnpm zip:ext
pnpm preflight     # must end with "Ready for the store."
```

The zip is `apps/extension/.output/circle-0.9.0-chrome.zip`. Install it once as an unpacked extension from `apps/extension/.output/chrome-mv3` and do the smoke test (step 14) before uploading.

## 13. Store submission

Everything to paste is in the **Circle: Chrome Web Store listing kit** doc, and the images are in `store/`.

1. **Package:** upload the zip from step 12 to the draft item from step 4.
2. **Store listing:** the description, category, screenshots and promo tiles.
3. **Privacy practices:** single purpose, a justification for each permission, "no remote code", the data usage ticks, the certifications and the privacy policy URL.
4. **Distribution:** *Unlisted* for the closed beta.
5. Submit. Allow up to a week for the first review: access to all sites and sensitive data get a closer look. If rejected, the email names the policy. Fix it, raise the version, and resubmit.

## 14. Smoke test (after every deploy)

On a clean Chrome profile with the store build:

- [ ] The welcome page opens; nothing happens on a page until "Sounds good".
- [ ] On a news article: hold Alt, click a paragraph, Enter. A real answer streams within about 2 seconds.
- [ ] Circle a table, press 1, and paste into Google Sheets: the columns hold.
- [ ] Save with S and a note; the Library shows it with a citation.
- [ ] Sign in with Google, then sign in on a second profile: the item syncs.
- [ ] In Gmail: Draft a reply → Put in Gmail. The draft is in the reply box above your signature; it isn't sent.
- [ ] Add to calendar → Connect Google Calendar → Add. The event appears with a 15-minute reminder.
- [ ] Hold Alt on your bank's site: nothing happens.
- [ ] On circleme.ai/skills, press Add to Circle on "Job post to tracker row"; on a LinkedIn job post it is ready action 3 and makes a table.
- [ ] Buy Pro in test mode: the plan changes in the Library.
- [ ] What I know: delete something learned; pause for an hour; Help improve Circle off.
- [ ] PostHog shows events from your test, with domains only.

## 15. Beta and launch

1. Share the unlisted link with about 100 waitlist students, plus a feedback form.
2. Run the weekly improvement loop from the build plan. Turn shared examples into eval cases (`apps/api/evals/cases.ts`) and bad sites into test pages (`tests/pages/`).
3. The public launch gate (from the plan): 3 or more circles per active user per day; the top action chosen about 80% of the time; 40% still using Circle after 2 weeks (proposed); 99.5% crash-free sessions.
4. When it's met, switch Distribution to *Public*.

## 16. Releasing an update

1. Raise the version in the five `package.json` files. Chrome needs a higher version for every upload.
2. Add a line to `CHANGELOG.md`.
3. Commit and tag: `git tag v0.9.1 && git push --tags`. The release workflow:
   - builds the store zip with the production settings stored as GitHub secrets and variables;
   - runs the preflight;
   - attaches the zip to a GitHub release.
4. Run any new database migration (step 2), deploy the API (step 8) before the extension if the API changed, then upload the zip.
5. Once Circle has a large user base, use the store's staged rollout to release to a small share of users first.

## 17. Keys and renewals

| What | When |
| --- | --- |
| Microsoft client secret | Renew before it expires (24 months) |
| `SESSION_SECRET` | Rotating it signs everyone out of sync (local Libraries are kept) |
| `INTEGRATIONS_KEY` | Never rotate without a migration; losing it disconnects every calendar |
| Anthropic spend limit | Review monthly against usage |
