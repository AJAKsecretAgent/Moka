# Moka

**LinkedIn without the larp.** Founders and engineers text one iMessage number. Moka reads their site in a cloud browser to build the profile itself, finds one person nearby worth a coffee, and when both say yes it opens a three-way group chat with an intro and a poll of three nearby spots. No profile to fill in, no app, no resumes.

A Merry Shipmas 2026 (NERDCONF) entry: Linq challenge ("One Text Away"), with the Luxor Agent Cloud and Shelled AI power-ups. The spec is [`PLAN (2).md`](PLAN%20(2).md); build notes and vendor facts are in [`HANDOFF.md`](HANDOFF.md).

## The one task

Text Moka "coffee with a founder near me this week". Moka replies with one person and a one-line reason. When both people say yes, Moka opens a group chat with the two of them, introduces them, and posts a poll of 3 nearby spots.

## How it works

```
iPhone ──iMessage──▶ Linq ──webhook──▶ /api/linq/webhook ─┐
browser tester ─────────────────────▶ /api/brain ─────────┤
                                                           ▼
                                   lib/brain  (state machine; LLM only parses and phrases)
                                     │  onboarding: founder/engineer + purpose → site + place
                                     │  find_match → lib/matcher (embeddings + purpose fit + distance)
                                     │  yes/yes → group chat + opener + spots poll (lib/spots)
                                     ▼
              lib/brain/execute ── iMessage: Linq sends, every one through the budget guard
                                └─ web: stored turns + simulated group (no Linq budget spent)

site read: lib/luxor → Luxor sandbox runs luxor/enrich.mjs (Playwright) → /api/ingest/enrich
           → LLM extraction on our side → markReady → "Got it, you're building …"
```

- **Brain** (`lib/brain`): a deterministic state machine shared by both channels. `handleTurn` returns `{replies, actions}` and never calls Linq. Keyword rules run first; the LLM is only asked when they find nothing.
- **Vibe check** (`lib/personality.ts`): right after "founder or engineer?", Moka sends 5 either/or questions in one message and reads the reply ("abbab", or free text through the model). Each user gets a character profile in `users.personality`: raw answers, a 0 to 1 score per trait, an archetype ("night-owl Craftsperson") and a one-line summary. One retry, then it moves on; "skip" skips it; "vibe check" retakes it later. It costs one extra Linq message per person.
- **Personality card** (`app/card/[token]`, `lib/card.ts`): text "my card" and Moka replies with a private link to your card: archetype, the five answers as sliders, what you're working on and what you're up for. No login: the link carries the user id plus an HMAC of it (keyed with `MS_HASH_SECRET`), so it can't be guessed. It never shows a phone number, email, last name or personal link, and it unfurls in iMessage as an image of the card (`opengraph-image.tsx`). Optional: the task itself still finishes in iMessage.
- **Matcher** (`lib/matcher`): score = 0.4·cosine + 0.25·purpose fit + 0.15·distance decay (0 at 30 miles) + 0.2·personality compatibility (shared rhythm for coffee; opposite role and decision style for cofounders). One LLM call writes the rationales and the opener, using only the shared traits the code verified. See [`proof/shelled.md`](proof/shelled.md) for its status.
- **Match on join**: the last onboarding message already carries a first intro ("You're in. Maya is ... Want an intro?"), so nobody has to know to ask. People who join with nobody nearby are told they're first in line; they stay in the pool, get offered to the next good newcomer, and are texted only once that newcomer says yes. Anyone with an intro already waiting on their answer is skipped. A new ask replaces an unanswered offer.
- **Linq** (`lib/linq.ts`): Standard Webhooks verification, both payload versions, group creation, display name, poll, typing, and `guardedSend`, which stops proactive sends at 85% of the cap and everything at the cap.
- **Luxor** (`lib/luxor.ts`, `luxor/`): see [`proof/luxor.md`](proof/luxor.md).
- **Spots** (`lib/spots.ts`): Overpass around the midpoint, falling back to Nominatim when Overpass is busy, cached 7 days, 3 picks weighted toward cafes.
- **Store** (`lib/db.ts`): Supabase (Postgres + PostGIS + pgvector), or an in-memory store seeded with 8 demo profiles when Supabase is not configured.

## Run it locally

Node 22 or newer.

```bash
npm install
npm run dev            # http://localhost:3000
```

It starts with no env file at all: the in-memory store, keyword parsing, a local embedding and template rationales. The browser tester runs the whole task against the demo profiles. Geocoding and spots use the public Nominatim and Overpass APIs, so they need network access.

```bash
npm run typecheck
npm run lint
npm test               # matcher, brain flow, webhook, redaction, rate limits
npm run build
```

## Environment

Copy `.env.example` to `.env.local` and set the same keys in Vercel. Every key is optional at boot; `/api/health` reports which integrations are live.

| Key | What it turns on |
|---|---|
| `LINQ_API_KEY`, `LINQ_FROM_NUMBER`, `LINQ_WEBHOOK_SECRET` | The iMessage line. Without the secret the webhook rejects everything. |
| `LINQ_BUDGET_MODE`, `LINQ_BUDGET_CAP` | `total` (default) or `daily`, and the cap (100). |
| `LINQ_GROUP_MODE` | `group` (default) or `dm` if the sandbox line cannot create groups. |
| `OPENAI_API_KEY` | `gpt-4o-mini` parsing and writing, `text-embedding-3-small`. Set a monthly spend limit. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Persistent storage. Run `supabase/migrations/0001_init.sql` first. |
| `LUXOR_AUTH_TOKEN`, `INGEST_TOKEN`, `APP_URL`, `LUXOR_IMAGE` | Site reading. Needs a public https `APP_URL`. |
| `REPO_URL`, `SHELLED_SHARE_URL` | Links on the companion page. |
| `CRON_SECRET` | Lets Vercel call `/api/cron`. |
| `MS_INGEST_KEY`, `MS_PROJECT_ID`, `MS_HASH_SECRET` | Merry Shipmas unique-sender counter and hashing. |

## Scripts

| Command | What it does |
|---|---|
| `npm run seed:demo` | Inserts the 8 demo profiles into Supabase with real embeddings. |
| `npm run luxor:image` | Builds the Luxor image with Playwright and Chromium; prints `LUXOR_IMAGE`. Needs `REPO_URL`. |
| `npm run luxor:directory -- "Palo Alto" 25` | Reads YC company sites in a sandbox to fill the startup map. |

## Endpoints

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/health` | public | `{ok, db, linq, luxor, openai, budget, version}` |
| `POST /api/brain` | public, rate-limited | Browser tester: `{sessionId, text}` → `{replies, simulated, cursor}`. 429 past 30 turns/session/hour, 60/IP/hour or 500 characters. |
| `GET /api/brain?sessionId=&after=` | public | Messages that arrived later (the Luxor result). |
| `GET /api/turns` | public | Last 50 turns, redacted. |
| `POST /api/linq/webhook` | Linq signature | Inbound iMessage. |
| `POST /api/ingest/enrich`, `/api/ingest/startups` | `INGEST_TOKEN` | Called from inside Luxor sandboxes. |
| `GET /api/cron` | `CRON_SECRET` | Daily: expire unanswered matches, close finished groups, fail stuck runs. |

## Manual steps (a person has to do these)

1. Sign in at app.merryshipmas.com, pick the Linq challenge, save the deployed URL, and copy `MS_INGEST_KEY` and `MS_PROJECT_ID`.
2. Claim the Linq sandbox number, create the webhook subscription pointing at `https://<app>/api/linq/webhook?version=2026-02-03`, and copy the `whsec_` secret.
3. Run the two-iPhone group creation test in plan section 5. If it fails, set `LINQ_GROUP_MODE=dm`.
4. Create the Supabase project, run the migration, copy the URL and service role key, then `npm run seed:demo`.
5. Create the Luxor workspace and check the credit balance and network mode (see `proof/luxor.md`).
6. Add an OpenAI key with a monthly spending limit.
7. Deploy to Vercel and set the env vars.
8. Paste the plan section 8 prompt into Shelled, save the share link, and fill in the private form.
9. Record the demo video and fill in `proof/`.
