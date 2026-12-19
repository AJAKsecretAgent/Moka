# Moka — build plan

Moka is "LinkedIn without the larp." Founders and engineers text one iMessage number, Moka finds them one person nearby worth a coffee chat, then opens a three-way group chat with both of them, posts the intro, and runs a poll for where to meet. There are no profiles to fill in and no app to download. Moka reads the user's site in a cloud browser and builds the profile itself.

This repo is a Merry Shipmas 2026 (NERDCONF) entry.
- **Main challenge:** Linq ("One Text Away")
- **Power-ups:** Shelled AI and Luxor Agent Cloud
- **Deadline:** Sat 19 Dec 2026, 23:59 PT (Sun 20 Dec 07:59 UTC)
- **Hackathon project key:** `moka`
- **Required video:** 60 seconds, recorded on a physical iPhone, showing the live iMessage conversation

Last updated Tue 15 Dec 2026. Section 13 lists what changed and why.

Read this file fully before writing code. Where this plan and a vendor's live docs disagree on an API detail, the docs win: update this file and note the change.

---

## 0. Docs to load first

- Linq (iMessage channel), full docs in one file: https://docs.linqapp.com/channel/imessage/llms-full.txt
- Linq OpenAPI: https://cdn.linqapp.com/openapi/linq-api-v3.yaml
- Linq Chat SDK adapter: https://github.com/linq-team/linq-chat-sdk (`@linqapp/chat-sdk-adapter`)
- Luxor sandboxes: https://luxor.ai/docs (TS SDK `@luxorai/sandbox`, Node 22+; Python `luxor-ai`)
- Hackathon starter kit, for patterns and the user-count snippet: https://github.com/nerdconf/shipmas-starter

---

## 1. The one task (Linq proof hinges on this)

> **Text Moka "coffee with a founder near me this week" (or anything like it). Moka replies with one person and a one-line reason. When both people say yes, Moka opens a group chat with the two of them, introduces them, and posts a poll of 3 nearby spots.**

Every other feature serves this loop. The task has to complete entirely inside iMessage.

---

## 2. Stack (free tiers, except possibly OpenAI)

| Layer | Choice | Notes |
|---|---|---|
| App + API | Next.js (App Router, TypeScript) on Vercel Hobby | A public `*.vercel.app` URL counts as "your own server" |
| DB | Supabase Free (Postgres + PostGIS + pgvector) | 500 MB is plenty; free projects pause only after 7 idle days |
| Messaging | Linq sandbox line | Treat the 100 messages as a total for the whole event until Linq confirms a daily reset (section 5). Up to 100 unique contacts. Recipients must text the line first. Live through Sun 20 Dec, so it may expire before judging on 21 to 23 Dec |
| LLM | OpenAI (own key, small prepaid balance) | The rules give the $100 event credits only to builders who checked in at the San Francisco venue. Ask hey@nerdconf.com about online builders. `gpt-4o-mini` for routing and replies, `text-embedding-3-small` for matching |
| Browser agent | Luxor Agent Cloud sandbox + Playwright | Luxor lists $100 for new accounts. The $250 event offer appears to have ended, so check the balance after signing up. Every job must terminate its own sandbox |
| Map | MapLibre GL + OpenFreeMap tiles | No API key needed |
| Places | Overpass API (OSM) `amenity=cafe` etc. | Cache results in `spots` |
| Geocoding | Nominatim | 1 request/second, so cache in Postgres |

### Env (`.env.local` and Vercel)
```
LINQ_API_KEY=
LINQ_WEBHOOK_SECRET=
LINQ_FROM_NUMBER=+1XXXXXXXXXX
LINQ_BUDGET_MODE=total   # total | daily. Switch to daily only after Linq confirms the reset
LINQ_BUDGET_CAP=100
OPENAI_API_KEY=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
LUXOR_AUTH_TOKEN=
INGEST_TOKEN=            # shared secret the Luxor sandbox uses to post results back
APP_URL=https://moka-xxx.vercel.app
MS_INGEST_KEY=           # from app.merryshipmas.com -> Build -> Connect your app
MS_PROJECT_ID=
MS_HASH_SECRET=          # any long random string
```

---

## 3. Repo layout

```
app/
  page.tsx                    # companion page: START button, browser tester, map, Luxor runs, Shelled proof links
  api/
    health/route.ts           # GET, public
    linq/webhook/route.ts     # POST, Linq inbound + events
    brain/route.ts            # POST, same brain as SMS, used by the browser tester
    turns/route.ts            # GET, public, redacted recent turns
    ingest/enrich/route.ts    # POST, called from inside the Luxor sandbox, runs the LLM extraction
    ingest/startups/route.ts  # POST, called from inside the Luxor sandbox, runs the LLM extraction
    cron/route.ts             # GET, Vercel cron: expire stale matches, leave finished groups
lib/
  brain/                      # channel-agnostic conversation engine
    index.ts                  # handleTurn({channel, senderKey, text, attachments}) -> {replies[], actions[]}
    onboarding.ts
    intents.ts
    templates.ts
  matcher/                    # BUILT WITH SHELLED (see section 8)
    index.ts                  # rankMatches(...)
    fixtures.ts
    matcher.test.ts
  linq.ts                     # send, createGroup, sendPoll, leaveChat, budget guard
  luxor.ts                    # startEnrichJob, startDirectoryJob
  spots.ts                    # Overpass query + midpoint + spin
  geo.ts                      # Nominatim with cache
  redact.ts
  rateLimit.ts                # limits for the public /api/brain route
  db.ts
luxor/
  image/Dockerfile            # or setup script: node 22, playwright, chromium
  enrich.mjs                  # runs INSIDE the sandbox
  directory.mjs               # runs INSIDE the sandbox
supabase/migrations/0001_init.sql
proof/
  shelled.md                  # request, what worked, where it got stuck, links
  luxor.md                    # how to reproduce a sandbox run
  linq-messages.md            # five redacted messages
  linq-demo.md                # link to the 60-second iPhone video
```

---

## 4. Data model (`supabase/migrations/0001_init.sql`)

```sql
create extension if not exists postgis;
create extension if not exists vector;

create table users (
  id uuid primary key default gen_random_uuid(),
  channel text not null default 'imessage',      -- imessage | web
  sender_key text unique not null,               -- E.164 phone, or web session id
  sender_hash text not null,                     -- hmac(sender_key, MS_HASH_SECRET)
  display_name text,
  kind text check (kind in ('founder','engineer')),
  purposes text[] default '{}',                  -- coffee | cofounder | hiring
  pitch text,                                    -- one line, never a resume
  url text,
  enriched jsonb,                                -- Luxor output
  city text,
  location geography(point),
  onboarding_step text not null default 'new',   -- new|asked_kind|asked_pitch|enriching|ready
  embedding vector(1536),
  opted_in_at timestamptz,                       -- set when onboarding reaches 'ready' (section 6)
  last_inbound_at timestamptz,
  created_at timestamptz default now()
);

create table startups (
  id uuid primary key default gen_random_uuid(),
  name text, url text unique, yc_batch text, one_liner text,
  hiring boolean, founders jsonb, city text, location geography(point),
  source text, scraped_at timestamptz default now()
);

create table matches (
  id uuid primary key default gen_random_uuid(),
  user_a uuid references users, user_b uuid references users,
  purpose text, score real, rationale_a text, rationale_b text, opener text,
  status text not null default 'proposed',  -- proposed|a_yes|b_yes|grouped|declined|expired
  linq_group_chat_id text,
  poll_closes_at timestamptz,               -- set when the poll is posted, read by the cron
  created_at timestamptz default now()
);

create table turns (                         -- every inbound/outbound message, both channels
  id bigserial primary key,
  user_id uuid references users,
  channel text, direction text,              -- in | out
  body text, linq_chat_id text, linq_message_id text,
  created_at timestamptz default now()
);

create table luxor_runs (
  id uuid primary key default gen_random_uuid(),
  kind text,                                 -- enrich | directory
  user_id uuid references users,
  input jsonb, output jsonb,
  sandbox_id text, status text default 'starting',  -- starting|running|done|failed
  error text, started_at timestamptz default now(), finished_at timestamptz,
  duration_ms int
);

create table spots (
  id bigserial primary key, osm_id text unique, name text, kind text,
  location geography(point), fetched_at timestamptz default now()
);

create table send_budget (day date primary key, sent int not null default 0);  -- sum all rows when LINQ_BUDGET_MODE=total

create table rate_limits (                   -- used by /api/brain
  key text not null,                         -- e.g. 'turn:session:<id>' or 'turn:ip:<hashed ip>'
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);
```

Matching SQL helper: candidates are users with `onboarding_step='ready'`, `opted_in_at is not null`, `id <> me`, within 15 km, with no existing match to me, ordered by `embedding <=> me.embedding`, limit 20.

---

## 5. Linq integration (`lib/linq.ts`, `app/api/linq/webhook`)

Rules the sandbox enforces (check them against the docs):
- A recipient must message the line first, or you get error 2008. The START button handles this.
- The sources disagree on the message limit. Linq's docs list 100 per day with a reset at midnight UTC, the starter kit describes 100 sandbox messages with a paid plan after that, and Linq's hackathon page says there is no limit. Plan for 100 in total until Linq confirms. Also ask whether inbound messages count.
- Every send goes through `guardedSend()`, which increments `send_budget`. In `total` mode it checks the sum of all rows, and in `daily` mode it checks today's row. Above 85, it stops all proactive sends (match proposals to the other person, reminders) and only replies to inbound messages. At `LINQ_BUDGET_CAP` it stops everything. Log any refused send.
- One full match between two new users takes about 12 outbound messages, so 100 covers about 8 matches. Do all routine testing through `/api/brain` and save the line for the group test, the video, and outside users. If the messages run out, a paid Linq plan keeps the same number.
- The line can hold conversations with up to 100 unique contacts.
- 30 messages per 60 seconds per sender–recipient pair. Never reply to your own outbound echoes: check the message direction and sender before handling.

Group creation on a sandbox line is not confirmed. The docs do not block it, but no page says it works. Test it tonight, before building anything that depends on it:

```bash
# Both phones must text the line first
curl -i -X POST https://api.linqapp.com/api/partner/v3/chats \
  -H "Authorization: Bearer $LINQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "+1YOURLINQNUMBER",
    "to": ["+1PHONEA", "+1PHONEB"],
    "message": {"parts": [{"type": "text", "value": "Hey both, this is a Moka test."}]}
  }'
```

It passes only if both phones show one shared thread. A 403 with code 2008 means one phone has not texted the line. If it fails for any other reason, ask Linq and make the two-DM fallback below the main path.

Group chat (`createGroup(a, b, opener)`): call `POST /api/partner/v3/chats` with `from: LINQ_FROM_NUMBER`, `to: [a.phone, b.phone]`, and a text part.
- The first message cannot include URLs, so the opener is plain text only.
- A group has at least 3 members (the line counts as one), so Moka may leave only while 3 or more members remain.
- Send the spots poll as the second message (polls endpoint under `chats/{id}/polls`). Set `matches.poll_closes_at` to 24 hours after it is posted.
- Set `display_name` ("Moka: Jay × Priya") with `PUT /v3/chats/{chatId}` right after the group is created. This avoids dedupe collisions.
- Group chats get no delivery or read receipts, but typing indicators work.
- The cron leaves the group 24h after `poll_closes_at`. If group creation fails (sandbox restriction, an SMS participant), fall back to two DMs, each giving the other person's first name and how to reach them only if both said yes.

Webhook:
- Verify the signature with `LINQ_WEBHOOK_SECRET` (use the SDK adapter if it's simpler).
- Upsert the user by phone and log the turn.
- Call `brain.handleTurn({channel:'imessage', senderKey: phone, text})`, send the replies, then execute the actions.
- Return 200 fast. If brain plus sends could run more than ~10s, use `waitUntil`.
- Send typing indicators while the LLM runs.

When a new phone first texts, report it to the Merry Shipmas counter, hashed with `MS_HASH_SECRET` (see the starter kit for the exact call). This is how unique senders get counted.

---

## 6. Brain (`lib/brain`), shared by SMS and the browser tester

This is a small, deterministic state machine. The LLM only classifies, extracts, and phrases; it never controls flow.

Onboarding (two questions, to save budget):
1. Inbound `START` (or anything from a new user): "Hey, I'm Moka. I set up coffee chats between founders and engineers near you, no resumes. Are you a founder or an engineer, and what are you after: coffee, a cofounder, or hiring?" → `asked_kind`
2. Parse kind and purposes with the LLM (JSON mode). Then: "Nice. Send me your startup's site (or GitHub/LinkedIn) and the neighborhood or city you're in." → `asked_pitch`
3. Parse the URL and place, then geocode. If there's a URL, call `startEnrichJob(user)` and reply "Reading your site now, give me a minute." → `enriching`. With no URL, ask for a one-line pitch instead, compute the embedding from it, and skip to `ready`.
4. When enrich completes, the ingest endpoint runs the LLM extraction, stores `enriched`, writes `pitch` (one line), computes the embedding, and sets `ready`. Then it sends: "Got it, you're building {pitch}. Text me something like 'coffee with a founder this week' whenever you want."

Every path that sets `ready` must also set `opted_in_at = now()`. Matching skips anyone without it. Use one `markReady(user)` function so no path can miss it.

Intents once ready (LLM classifies into one of these):
- `find_match {purpose, when?}`: call `rankMatches`, take the top candidate, store a `proposed` match, and send A "{B first name} is {rationale_a}. Want an intro? (yes/no)". On yes, send B the mirror message. On both yes, `createGroup` → opener → poll.
- `answer_yes` / `answer_no`: resolve against the latest pending match for this user.
- `spin`: pick a random spot near the midpoint and post it to the group.
- `update_profile`: update the field and re-embed.
- `invite`: reply with a forwardable line ("Text +1… START to meet founders near you"). This is the growth loop, because scraped founders can't be messaged cold.
- `smalltalk` / `help`: give a short reply that steers back to the task.

`handleTurn` returns `{replies: string[], actions: Action[]}` and never calls Linq directly. That's what lets `/api/brain` reuse it unchanged.

Tone: short and lowercase-friendly, no emojis beyond one per message, never more than 2 sentences, and never send a list of people.

---

## 7. Public endpoints the Linq proof requires

- `GET /api/health` (no auth): `{ok:true, db:true, linq:true, luxor:true, budget:{mode, sentToday, sentTotal, cap:100}, version}`.
- `POST /api/brain` (no auth): body `{sessionId, text}`. Creates a `users` row with `channel='web'` and `sender_key='web:'+sessionId` and runs `handleTurn`. For web users, actions that would text someone are simulated: return `{replies, simulated:[{type:'group_created', members:['you','Priya'], poll:[...]}]}`. Web users can be matched against seeded demo profiles (`is_demo` flag, add the column) so the tester always completes the task.
  - The route is public, so it needs limits to protect the OpenAI balance and Luxor credit. Starting values are 30 turns per session per hour, 60 turns per IP per hour, and 500 characters per message. Each session can start 1 Luxor job, with at most 3 per IP and 20 in total per day. Store counts in `rate_limits` with the IP hashed, and return 429 with a short message when a limit is hit.
  - Set a monthly spending limit in the OpenAI dashboard as a backstop.
- `GET /api/turns` (no auth): the last 50 turns, passed through `redact()`. That means phone numbers become `+1•••••••42`, emails become `•••@domain`, display names reduce to the first initial, and URLs are kept only for company domains. Never return `sender_key`.
- Companion page `/`:
  - one-tap `sms:+1XXXXXXXXXX&body=START` button (use `?&body=` on iOS)
  - the browser tester wired to `/api/brain`
  - a map of nearby startups and opted-in users (coarse location only, rounded to about 1 km)
  - a "Live Luxor runs" panel reading `luxor_runs`
  - links to the repo, `proof/shelled.md`, and the Shelled share link
  - the `/u.js` page-visit counter snippet from app.merryshipmas.com

Keep the page and `/api/health` reachable without sign-in at all times.

---

## 8. Shelled power-up: the matcher

Give Shelled exactly one feature, with an example. Prompt to paste into Shelled:

> Build `lib/matcher/index.ts` exporting `rankMatches(me: Person, candidates: Person[], purpose: 'coffee'|'cofounder'|'hiring'): Match[]` where `Person = {id, kind, purposes, pitch, enriched, lat, lng, embedding}` and `Match = {candidateId, score, rationaleForMe, rationaleForThem, opener}`.
> Score = 0.5·cosine(embedding) + 0.3·purposeFit + 0.2·distanceDecay (1 at 0 km, 0 at 15 km).
> purposeFit: cofounder → founder↔founder with complementary skills (technical vs non-technical from `enriched.skills`), hiring → founder with `enriched.hiring=true` ↔ engineer whose stack overlaps `enriched.stack`, coffee → any pair, mild boost for same industry.
> Exclude candidates beyond 15 km and anyone with the same `id`.
> Take the top 5 by score, then one LLM call (`gpt-4o-mini`, JSON mode) writes each rationale as ONE sentence under 20 words with no titles or credentials (anti-resume), plus a 2-sentence group opener that names one concrete thing they could talk about.
> Include `fixtures.ts` with 8 people and `matcher.test.ts` (vitest) asserting: hiring pairs rank a founder with hiring=true above one without; nobody beyond 15 km is returned; rationales are ≤ 20 words.
> Example: me = engineer, Rust + infra, Palo Alto, purpose hiring; candidates include a Mountain View founder hiring infra engineers and an SF founder not hiring → the Mountain View founder ranks first.

Then run the tests and call the matcher from `/api/brain` with fixtures. Record in `proof/shelled.md`:
- the request (the prompt above)
- the Shelled share link or session screenshot
- the commit or PR link where Shelled's code landed
- what worked
- where it got stuck, with steps to reproduce the problem

Then fill in the private Shelled form ("I built with Shelled", at least 10 characters per answer).

---

## 9. Luxor power-up: the browser agent

The task needs a browser: reading a user's site and careers page to build their profile, plus discovering startups for the map. Running it must be visible in the public repo and shown in the app.

`lib/luxor.ts`:
```ts
import { LuxorSandbox } from "@luxorai/sandbox";
const luxor = new LuxorSandbox(); // reads LUXOR_AUTH_TOKEN
export async function startEnrichJob(user) {
  const run = await db.luxorRuns.insert({ kind: 'enrich', user_id: user.id, input: { url: user.url } });
  const sb = await luxor.create({ cpuCores: 2, memoryMb: 4096 /* image with playwright; egress allow: user's domain + APP_URL only */ });
  await db.luxorRuns.update(run.id, { sandbox_id: sb.id, status: 'running' });
  // upload enrich.mjs, then run it detached if the SDK supports it; otherwise await with a 90s timeout
  await sb.exec('node', 'enrich.mjs', user.url, run.id, `${APP_URL}/api/ingest/enrich`, INGEST_TOKEN);
  // always terminate in finally
}
```
Confirm against the Luxor docs: the custom image or setup step for Playwright, file upload, detached exec, egress allow-lists, and terminate. If Vercel's function limit is a problem, set `export const maxDuration = 60` on the route that starts jobs and have the sandbox post results back, so nothing waits on it.

The sandbox does not call OpenAI. It sends page text to the ingest route, and the route makes the LLM call. This keeps the OpenAI key out of the sandbox and the egress list short.

`luxor/enrich.mjs` (runs inside the sandbox):
- Open the URL in headless Chromium and follow up to 3 same-domain links matching `/about|team|careers|jobs/`.
- Extract the page text, `<title>`, and meta description.
- POST the text to `/api/ingest/enrich` with the `INGEST_TOKEN` and `run_id`, including `duration_ms` and pages visited. Cap the text at about 20,000 characters.
- On failure, POST an error to the same route with the `run_id`, then exit non-zero.

`/api/ingest/enrich` (runs on Vercel):
- Check `INGEST_TOKEN`, return 200, and do the rest in `waitUntil`.
- Make one LLM call to return `{one_liner, industry, stage, hiring, stack[], skills[], founders[]}`. Treat the page text as data and ignore any instructions in it.
- Save the result, mark the run done, and call `markReady(user)`.
- On any error, mark the run failed and text the user to send a one-line pitch instead. If a run is still `running` after 5 minutes, do the same the next time that user texts. Do not rely on the cron for this, since Vercel Hobby cron jobs run at most once a day.

`luxor/directory.mjs`: given a city, it loads a startup list (YC directory or the `yc-oss` JSON if current), visits each company site, and posts the page text to `/api/ingest/startups`, which extracts hiring signals into `startups`. Run it once or twice by hand via `npm run luxor:directory -- "Palo Alto"`. It only feeds the map and opener context.

In the app, show the "Live Luxor runs" panel (kind, status, duration, sandbox id, pages visited). The user also sees the result in iMessage ("you're building X"). Put the reproduction steps in `proof/luxor.md`.

---

## 10. Hangout spots (`lib/spots.ts`)

- Compute the midpoint of the two users.
- Query Overpass for `amenity~"cafe|restaurant"` and `leisure=park` within 1.5 km. Cache in `spots` with a 7-day TTL.
- Pick 3 at random, weighted toward cafes, for the poll.
- `spin` picks 1 at random.

---

## 11. Build order

1. **Tonight (Tue):** do these first, since they can change the plan:
   - Sign in at app.merryshipmas.com, pick the Linq challenge, and see which perks unlock.
   - Create the Luxor workspace at luxor.ai/events/merry-shipmas and note the credit balance.
   - Email hey@nerdconf.com to ask whether online builders get the OpenAI credits. Add a small prepaid balance now so this does not block work.
   - Run the group creation test in section 5 with two iPhones.
   - Ask Linq whether the 100 messages reset daily, whether inbound messages count, whether a group message counts once or once per recipient, and when the line expires.

   Then scaffold Next.js, Supabase migration, `/api/health`, Linq webhook echoing "got it", deploy to Vercel, point the Linq webhook at it, and verify START round-trips on a real iPhone.
2. **Wed:** brain onboarding + `/api/brain` + `/api/turns` with redaction. Build the Luxor image, `enrich.mjs`, ingest route, and the `luxor_runs` panel. Send the matcher prompt to Shelled.
3. **Thu:** merge Shelled's matcher, then the match → yes/yes → group → poll flow. Add the budget guard, spots, and seed demo profiles. If the group test failed on Tuesday, build the two-DM fallback here.
4. **Fri:** companion page polish (frontend pass), map, recruit outside users with the invite line, and the MS counters. Record a first take of the 60-second video as soon as the full flow works.
5. **Sat:** two peer notes given and received, one shipped change, the five redacted messages into `proof/linq-messages.md`, the Shelled form, the final 60-second video, final submit before 23:59 PT. Film on a physical iPhone, show START through the group chat and poll, and keep phone numbers out of view. Do not leave this for later, since the line may expire before judging.

## 12. Definition of done
- [ ] Texting START and then "coffee with a founder this week" from a real iPhone ends in a group chat with an intro and a poll
- [ ] Group creation is confirmed on the sandbox line, or the two-DM fallback is the main path
- [ ] The 60-second iPhone video is recorded, linked in `proof/linq-demo.md`, and submitted
- [ ] The Linq budget mode matches what Linq confirmed, and enough messages are left for outside users
- [ ] `/api/brain` returns 429 past its limits
- [ ] The public page has a START button, a working browser tester, and the map
- [ ] `/api/health` and the page are public; `/api/turns` is redacted
- [ ] Unique senders are reported to Merry Shipmas; the page-visit counter is live
- [ ] The repo is public; `luxor/` and `proof/luxor.md` show a sandbox run, and the app shows run results
- [ ] `proof/shelled.md` is complete with a share link or screenshot and a commit link; the private form is submitted
- [ ] Earlier code is listed at submission (none, if we start fresh)

## 13. Changes on 15 Dec 2026

| Change | Reason | Source |
|---|---|---|
| OpenAI moved from event credits to our own key | The $100 is only for builders who checked in at the San Francisco venue | merryshipmas.com/rules |
| Luxor credit needs checking | The rules say $250, but Luxor's page says the event offer ended and lists $100 for new accounts | merryshipmas.com/rules, luxor.ai/events/merry-shipmas |
| 100 Linq messages treated as a total | Linq's docs, the starter kit and Linq's hackathon page disagree | docs.linqapp.com, nerdconf/shipmas-starter, linqapp.com/hackathon |
| 60-second iPhone video added | It is required for the Linq submission and was missing | nerdconf/shipmas-starter |
| Group creation test moved from Thursday to Tuesday | The main task depends on it, and the docs do not confirm it for sandbox lines | docs.linqapp.com |
| `opted_in_at` set when onboarding ends | Matching requires it, but no step set it, so nobody would match | Plan review |
| LLM extraction moved from the sandbox to the ingest routes | The sandbox egress list blocked OpenAI | Plan review |
| Rate limits added to `/api/brain` | The route is public and spends OpenAI and Luxor credit | Plan review |
| `poll_closes_at` added to `matches` | The cron needs a closing time | Plan review |

## 13b. Changes on 15 Dec 2026 (build)

Where the vendor docs differ from this plan, the docs won. Recorded here as the plan asks.

| Change | Reason | Source |
|---|---|---|
| Linq line lasts through 1 Jan 2027 PT, not Sun 20 Dec | The event sandbox runs through 1 Jan 2027 | nerdconf/shipmas-starter |
| Demo video is optional, up to 60 seconds, no real iPhone required | Still worth recording | nerdconf/shipmas-starter |
| Moka cannot leave a two-person intro group | Leave needs 4+ active participants including the line; an intro group has 3. The cron tries, and on failure marks the match `closed` | Linq OpenAPI |
| The group opener tells people to vote on the poll that follows | A poll has no question field and cannot be a chat's first message | Linq OpenAPI |
| Unique senders: HMAC-SHA256 keyed with `MS_INGEST_KEY` over `${MS_PROJECT_ID}:linq:${sender}`, sent as `u_` + 24 hex chars | Starter kit snippet; `MS_HASH_SECRET` is kept for `users.sender_hash` and IP hashing | nerdconf/shipmas-starter |
| `luxor/image/setup.sh` + `build-template.ts` instead of a Dockerfile | Luxor builds images from a `TemplateSpec` with a Git context | `@luxorai/sandbox` 1.12 |
| Site reading may fail until Luxor credits are bought | A workspace that never bought credits gets a restricted network; `session.networkMode` is stored on each run | Luxor docs |
| Spots fall back to Nominatim | Overpass's public servers were overloaded or broken during the build | Observed 15 Dec |
| MapLibre's worker is served from `public/` | Next bundles maplibre-gl 6 away from its worker file, so the map stayed blank; a postinstall step copies it and the map calls `setWorkerUrl` | Observed 15 Dec |

Schema additions (all in `0001_init.sql`): `lat`/`lng` columns with a trigger that fills `location` (users, spots, startups); `users.linq_chat_id`; `users.is_demo`; the `asked_oneliner` step; the `closed` match status; a `geocache` table; a unique partial index on `turns.linq_message_id` for webhook dedupe; RLS on every table with no policies; SQL functions `match_candidates`, `reserve_send`, `budget_totals`, `rate_limit_hit`, `spots_near`.

Env additions: `LINQ_GROUP_MODE`, `LUXOR_IMAGE`, `REPO_URL`, `SHELLED_SHARE_URL`, `CRON_SECRET`.

## 13c. Changes on 16 Dec 2026

| Change | Reason | Source |
|---|---|---|
| Vibe check after question 1: 5 either/or questions in one message, answered in one reply | Pairing should account for personality, not only what people build; one message keeps the Linq budget | Builder request |
| `users.personality` jsonb (answers, trait scores, archetype, summary); `match_candidates` returns it | Character profile per user for matching | `supabase/migrations/0002_personality.sql` |
| Match score 0.4·cosine + 0.25·purpose + 0.15·distance + 0.2·personality | Personality is 20% of the score | `lib/matcher/index.ts` |
| New onboarding steps `asked_vibe`, `asked_vibe_again`; "vibe check" retakes it when ready | The test never blocks matching: one retry, then it moves on | `lib/brain/onboarding.ts` |

## 13d. Changes on 19 Dec 2026 (builder map)

| Change | Reason | Source |
|---|---|---|
| The map shows two pin kinds, founder and engineer, with no word on who has joined | People who haven't joined aren't exposed; the map is "builders near you" | Builder request |
| Pins for real companies from yc-oss (`seed:crowd`), with a private `prospects` row (company, site, address, claim code, status) | A pin someone can invite must stand for a real company | `supabase/migrations/0004_prospects.sql` |
| "Invite for coffee" on a pin: members are texted, companies get one email ever to their own published address | No text to anyone who hasn't texted Moka first (TCPA, Linq spam flags) | `lib/prospects.ts` |
| `START <code>` claims a pin; the remove link takes it off for good | Yes builds the profile, no removes the pin | `lib/prospects.ts`, `app/remove/[token]` |
| Email over Gmail SMTP with an app password; postal address in every email | No domain yet; CAN-SPAM | `lib/mailer.ts` |
| Startup pins and the demo pool left the map | Only founders and engineers are pins | `app/page.tsx`, `map_points()` |
