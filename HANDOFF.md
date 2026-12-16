# Moka handoff

Written Tue 15 Dec 2026 so the build can continue on another machine. The work stopped partway through the plan because the first machine ran out of disk space (about 1 GB free), not because of a problem in the code.

Read `PLAN (2).md` first. It is the spec. This file records what exists, what was decided while building, what the vendor docs said that differs from the plan, and what is left, in order.

## Update, later on Tue 15 Dec 2026 (second machine)

Steps 1 to 12 of "Remaining work" below are done in code. Typecheck, lint, 24 tests (matcher, brain flow on the in-memory store, webhook signature and parsing, redaction, rate limits) and the build pass. The built app was started with no env file and the browser tester was walked over HTTP from START to the simulated group with a real spots poll and `spin`; `/api/health` and `/api/turns` answer, and `/api/brain` returns 429 on the 31st turn in an hour and on a 501-character message. The page was checked in headless Edge, including the map.

Found and fixed while verifying:
- The map stayed blank: Next bundles maplibre-gl 6 away from its worker file. `postinstall`/`predev`/`prebuild` copy the worker to `public/` and `MapView` calls `setWorkerUrl`.
- The 10-second page refresh rebuilt the map each time; it is now created once and only its data changes.
- Overpass was overloaded and both mirrors were broken, so spots fall back to a Nominatim box search, filtered to the 1.5 km circle.
- "no site yet, Palo Alto" parsed as the place "no yet, Palo Alto"; such phrasing is stripped, and a place that does not geocode is retried by its comma parts.

**Not run yet, because they need accounts and keys:** Supabase (the migration has still never run against a database, so the `SupabaseStore` and the SQL functions are untested), the Linq webhook and every Linq call, a Luxor sandbox run and `npm run luxor:image`, OpenAI parsing and embeddings, and the Merry Shipmas calls. Expect the first live run of each to need small fixes. Everything in "Things only a person can do" is still open, and the `proof/` files are templates with the pending items marked.

## Start here on the new machine

```bash
git clone https://github.com/AJAKsecretAgent/Moka.git
cd Moka
npm install          # Node 22 or newer. Needs about 1 GB free for node_modules plus a build
cp .env.example .env.local   # optional: the app starts with every key empty
npm run typecheck    # passes
npm run lint         # passes
npm test             # 9 matcher tests pass
npm run build        # passes
npm run dev          # http://localhost:3000 shows a scaffold page
```

All five commands were run and passed on the first machine before the push. Everything is on `main`. Nothing was left uncommitted, and there are no secrets in the repo: `.env.local` is ignored and was never created.

The page at `/` is a scaffold with the logo and a notice. No API routes exist yet.

To hand this to Claude Code, a prompt like this is enough: "Read `PLAN (2).md` and `HANDOFF.md` in full, then finish the remaining work in HANDOFF.md in order, running typecheck, lint, tests and build after each group."

## What exists

| File | State |
|---|---|
| `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `vitest.config.ts`, `vercel.json`, `.gitignore` | Done. Next 16, React 19, TypeScript 6, vitest 5, eslint 9 |
| `.env.example` | Done. Lists every key, including the ones added below |
| `public/logo.png`, `app/icon.png` | The supplied emblem, moved from the repo root and copied as the favicon. Not altered |
| `app/layout.tsx`, `app/globals.css`, `app/page.tsx` | Scaffold only, so the app builds and starts. Step 7 below replaces all three |
| `supabase/migrations/0001_init.sql` | Done, not yet run against a database (no Postgres on the first machine) |
| `lib/config.ts` | Done. Env access through getters, plus `linqConfigured()`, `supabaseConfigured()`, `openaiConfigured()`, `luxorConfigured()`, `enrichAvailable()` |
| `lib/types.ts` | Done. `User`, `MatchRow`, `Turn`, `LuxorRun`, `Spot`, `Startup`, `Enriched` |
| `lib/llm.ts` | Done. `chatJSON()` returns null without a key or on failure; `embed()` falls back to `localEmbedding()` |
| `lib/matcher/index.ts`, `fixtures.ts`, `matcher.test.ts` | Done, 9 tests pass. See the Shelled note below |

Everything else in the plan's repo layout is still to write.

## Things only a person can do

These are from plan section 11 and cannot be done by a coding agent:

- Sign in at app.merryshipmas.com, pick the Linq challenge, save the deployed URL, and copy `MS_INGEST_KEY` and `MS_PROJECT_ID`.
- Claim the Linq sandbox number at linqapp.com/s/events/merry-shipmas, create the webhook subscription pointing at `https://<app>/api/linq/webhook?version=2026-02-03`, and copy the `whsec_` secret.
- Run the two-iPhone group creation test in plan section 5. If it fails, set `LINQ_GROUP_MODE=dm`.
- Create the Supabase project, run the migration, and copy the URL and service role key.
- Create the Luxor workspace and check the credit balance. See the restricted network note below.
- Add an OpenAI key with a monthly spending limit.
- Deploy to Vercel and set the env vars.
- Paste the section 8 prompt into Shelled, save the share link, and fill in the private form.
- Record the demo video.

## Where the vendor docs differ from the plan

The plan says the docs win. Add these to plan section 13 when the build is finished.

| Topic | Plan says | Docs say | What to do |
|---|---|---|---|
| Linq line lifetime | May expire Sun 20 Dec, before judging | Starter kit: event sandbox runs through 1 Jan 2027 PT | No need to rush the video for that reason |
| Demo video | Required, 60 seconds, physical iPhone | Starter kit: optional, up to 60 seconds, no real iPhone recording required | Still worth recording |
| Leaving a group | Moka may leave while 3 or more members remain | OpenAPI: leave is supported only with 4 or more active participants including the line | A two-person intro group has exactly 3, so the leave call will fail. The cron should try it, and on failure just mark the match `closed` |
| Poll question | Not mentioned | A poll has no title or question field and cannot be the first message of a chat | The opener (first message) must tell people to vote on the poll that follows |
| Unique sender count | Hash with `MS_HASH_SECRET` | Starter kit: HMAC-SHA256 keyed with `MS_INGEST_KEY` over `` `${MS_PROJECT_ID}:linq:${sender}` ``, send `u_` + first 24 hex chars | Use the starter kit call exactly (below). Keep `MS_HASH_SECRET` for `users.sender_hash` and for hashing IPs |
| Luxor image | `luxor/image/Dockerfile` | Luxor builds images from a `TemplateSpec` and a Git context, not a Dockerfile | Write `luxor/image/setup.sh` and `luxor/image/build-template.ts` instead |
| Luxor network | Allow-list the user's domain and `APP_URL` | A workspace that has never bought credits gets a restricted network: only common developer services are reachable | Enrichment of arbitrary sites will fail until credits are bought. Check `session.networkMode` and record this in `proof/luxor.md` |

### Linq API facts (base `https://api.linqapp.com/api/partner`, Bearer auth)

- Create chat or group: `POST /v3/chats` with `{from, to:[...], message:{parts:[{type:"text", value}]}}`. The response has `chat.id`. No URLs in the first message. Repeating the same `from` and `to` returns the existing chat unless the group has a `display_name`.
- Send to a chat: `POST /v3/chats/{chatId}/messages` with `{message:{parts:[...]}}`.
- Name a group: `PUT /v3/chats/{chatId}` with `{display_name}`.
- Poll: `POST /v3/chats/{chatId}/polls` with `{poll:{options:[{text}], idempotency_key}}`. At least 2 options. Returns 202.
- Leave: `POST /v3/chats/{chatId}/leave`.
- Typing: `POST` and `DELETE /v3/chats/{chatId}/typing`. A start lasts about 85 seconds and clears when a message is sent.
- Health check candidate: `GET /v3/phone_numbers`.
- Webhook signature (Standard Webhooks): headers `webhook-id`, `webhook-timestamp`, `webhook-signature`. Signed content is `` `${id}.${timestamp}.${rawBody}` ``. The key is the secret with `whsec_` stripped, base64-decoded. HMAC-SHA256, base64, compared against each space-separated `v1,<sig>` entry in constant time. Reject timestamps older than 5 minutes.
- Webhook envelope: `{event_type, event_id, data}`. For `message.received` in version `2026-02-03`: `data.chat.id`, `data.chat.is_group`, `data.id`, `data.direction` (`inbound`), `data.sender_handle.handle`, `data.sender_handle.is_me`, `data.parts[]` (`{type:"text", value}` or `{type:"media", url, mime_type}`). Version `2025-01-01` uses `data.chat_id`, `data.from`, `data.is_from_me`, `data.is_group`, `data.message.id`, `data.message.parts`. Handle both.
- Delivery is at least once, with a 10 second response timeout. Return 200 first and do the work in `waitUntil`. Deduplicate on the message id.
- Error 2008 (403): the recipient has not texted the sandbox line. Rate limit: 30 messages per 60 seconds per pair, error 1007 with `Retry-After`.

### Merry Shipmas calls

```js
// On a phone's first inbound text, server-side
import { createHmac } from "node:crypto";
const digest = createHmac("sha256", process.env.MS_INGEST_KEY)
  .update(`${process.env.MS_PROJECT_ID}:linq:${sender}`).digest("hex");
await fetch("https://app.merryshipmas.com/api/v1/public/users", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-MS-Ingest-Key": process.env.MS_INGEST_KEY },
  body: JSON.stringify({ project_id: process.env.MS_PROJECT_ID, channel: "linq", hashed_person_id: `u_${digest.slice(0, 24)}` }),
  redirect: "error",
});
```

```html
<!-- In <head> of the companion page -->
<script defer src="https://app.merryshipmas.com/u.js" data-project="moka"></script>
```

### Luxor SDK facts (`@luxorai/sandbox` 1.12, Node 22+)

- `new LuxorSandbox()` reads `LUXOR_AUTH_TOKEN`. `create({cpuCores, memoryMb, image, allowDomains, maxDurationMs, env})` returns a ready `Session`.
- `session.writeFile(path, data)`, `session.exec(argv, {timeoutMs, env, cwd})`, `session.close()` terminates, `session.release()` frees the local handle and leaves the sandbox running, `client.get(sessionId)` gets a handle back later.
- A command returns when stdout and stderr reach EOF. To detach, redirect both: `sh -c "node enrich.mjs ... >/home/tenki/enrich.log 2>&1 &"`. The guest workdir is `/home/tenki`.
- `allowDomains` takes exact hosts, `*.x.com` (one label) or `**.x.com` (any depth). Neither wildcard matches the apex.
- A timed-out exec resolves with `status: "TIMED_OUT"`; it does not throw.
- Without `maxDurationMs` a session times out after 30 minutes and is then paused, not terminated, so every job still has to close its sandbox.
- Images: `new TemplateSpec().withGitContext({repo, ref}).workdir(...).copy(src, dest).run(cmd)`, then `createTemplate({name, spec})` and `buildTemplate(template, {waitForCompletion: true})`. Launch with `create({image: build.image})`.

### Other endpoints checked

- OpenFreeMap dark style: `https://tiles.openfreemap.org/styles/dark` (responds 200, no key).
- YC list: `https://yc-oss.github.io/api/companies/all.json` (about 11 MB; fields include `name`, `website`, `one_liner`, `batch`, `isHiring`, `all_locations`).

## Decisions already made

These go beyond the plan. Keep them, or change them deliberately.

**Schema additions** (all in the migration):
- `users.lat`, `users.lng` with a trigger that fills `location`. Same on `spots` and `startups`. PostgREST returns geography as WKB hex, so the app reads and writes plain numbers.
- `users.linq_chat_id`: the 1:1 chat with the line, saved from the inbound webhook, used for every later send to that person.
- `users.is_demo` (the plan asks for it in section 7).
- `asked_oneliner` onboarding step: waiting for the one-line pitch when there is no site or enrichment failed.
- `closed` match status: a group the cron has finished with.
- `geocache` table for Nominatim results.
- Unique partial index on `turns.linq_message_id`, so inserting the inbound turn is the webhook dedupe check.
- RLS enabled on every table with no policies. The app uses only the service role key.
- SQL functions: `match_candidates(p_me, p_demo, p_max_km, p_limit)`, `reserve_send(p_mode, p_limit)` (atomic budget check and increment), `budget_totals()`, `rate_limit_hit(p_key, p_window)`, `spots_near(...)`.

**Env additions**: `LINQ_GROUP_MODE` (`group` or `dm`), `LUXOR_IMAGE`, `REPO_URL`, `SHELLED_SHARE_URL`, `CRON_SECRET`.

**Running without keys.** Each integration degrades instead of crashing:
- No OpenAI key: keyword routing for intents, `localEmbedding()` for vectors, template rationales in the matcher.
- No Supabase: an in-memory store behind the same interface, kept on `globalThis`, seeded with the 8 fixtures as demo profiles. For local work and tests only; `/api/health` reports `db:false`.
- No Luxor token, no `INGEST_TOKEN`, or a localhost `APP_URL`: skip enrichment and ask for the one-line pitch.
- No Linq secret: the webhook rejects every request. There is no bypass.

**Matcher.**
- `rankMatches` is async because it makes one LLM call.
- A rationale is a fragment that completes "<first name> is …", so the brain can write "Priya is building payroll for dental clinics, about 2 km from you. Want an intro? (yes/no)".
- The opener uses the literal placeholders `{me}` and `{them}`. The brain fills in first names, because `Person` has no name field.
- The 8 fixtures double as the demo profiles.

**Shelled.** The plan says the matcher is built with Shelled. The matcher in this repo was written by Claude Code to the same spec so the app works end to end. `proof/shelled.md` must say that plainly until the Shelled run is done and its code is merged or compared. Do not claim Shelled wrote this version.

**Names.** Onboarding never asks for a name, and the two questions are fixed by the plan. Take the name from the user's own messages if they give one, from `enriched.founders` for founders, or from an `update_profile` turn. Templates need a version without a name ("a founder near you is …", group name "Moka: coffee intro").

**Web tester.**
- Web users match only against `is_demo` profiles. iMessage users match only against real iMessage users.
- If no demo profile is within 15 km of the tester, shift the demo profiles to sit around the tester before ranking, so the tester always completes the task.
- A demo profile answers yes automatically.
- Async messages (the "Got it, you're building …" text after enrichment) are stored as outbound turns. The tester needs a way to fetch them: `GET /api/brain?sessionId=…&after=<turnId>`.

**Brain design** (not written yet):
- `handleTurn(input, {enrichGate})` returns `{replies, actions}` and never calls Linq.
- Actions: `start_enrich`, `propose_to_other`, `notify`, `create_group`, `post_spin`.
- Two executors in `lib/brain/execute.ts`: a live one for the webhook and a simulated one for `/api/brain`.
- Match flow: A asks, so a `proposed` match is stored and A gets the proposal. A says yes, so the status becomes `a_yes` and B gets the mirror message (a proactive send). B says yes, so the group is created. B says no, so the match is `declined` and A is told.
- A user counts as "awaiting an answer" only for a `proposed` match where they are A, or an `a_yes` match where they are B.
- In a group chat the brain handles only `spin`, by keyword, and ignores everything else to save budget.
- At the start of a turn, if the user is `enriching` and their run has been `running` for more than 5 minutes, mark it failed, terminate the sandbox, and ask for the one-line pitch.

**Budget.**
- Every outbound message, including the group opener and the poll, goes through `guardedSend(class, fn)`.
- Class `proactive` is refused above 85% of the cap. Everything is refused at the cap.
- The group opener and poll count as replies, since they follow an inbound yes.

**Luxor flow.**
- The route that starts a job writes `enrich.mjs` into the sandbox, starts it detached, and calls `session.release()`.
- The sandbox posts page text to `/api/ingest/enrich` with `Authorization: Bearer INGEST_TOKEN`.
- The ingest route runs the LLM extraction, calls `markReady`, and closes the sandbox with `client.get(sandbox_id)` then `close()`.
- Backstops: `maxDurationMs` of about 5 minutes, the stale-run check on the user's next text, and the daily cron.
- Pass the token to the sandbox as an env var, not argv.
- `next.config.ts` already traces `luxor/*.mjs` into the API functions so they can be read from disk.
- The directory job runs from a CLI script, so it can await the exec and close in `finally`.
- The launcher should fetch the YC list first, pick the companies for the city, and pass that list into the sandbox, so the egress allow-list can name those company domains.

**Companion page.**
- `app/page.tsx` is a server component with `dynamic = "force-dynamic"`. It reads Luxor runs and map points straight from the store and passes them to client components.
- A small client component calls `router.refresh()` on an interval for the "live" panel, so no extra API routes are needed.
- Palette from the logo: near-black background, cream `#f8dcb0`, orange `#ff6a13`.
- START link: `sms:+1XXXXXXXXXX?&body=START`.

## Remaining work, in order

1. **`lib/db.ts`**: a `Store` interface with Supabase and in-memory implementations. Methods needed:
   - Users: get by id, get by sender key, create, update, `findCandidates`, map points.
   - Matches: create, get, update, open matches for a user, grouped match for a user, match by group chat id, stale matches, groups to close.
   - Turns: insert (returns null on a duplicate message id), recent, outbound after an id.
   - Luxor runs: create, update, get, recent, latest for a user, stale.
   - Spots: near a point, upsert.
   - Budget and limits: totals, `reserveSend`, `rateLimitHit`.
   - Geocache: get, set.
   - Startups: upsert, list.
   - Embeddings go to Supabase as the string `[1,2,…]` and come back as a string to parse.
2. **`lib/redact.ts`** (phones to `+1•••••••42`, emails to `•••@domain`, names to the first initial, URLs cut to the company domain and dropped for personal profile links), **`lib/rateLimit.ts`** (limits in plan section 7), **`lib/geo.ts`** (Nominatim, 1 request per second, cached, with a User-Agent), **`lib/spots.ts`** (Overpass within 1.5 km of the midpoint, 7-day cache, 3 picks weighted toward cafes, `spin`).
3. **`lib/linq.ts`**: API client, `guardedSend`, `sendMessage`, `createGroup`, `setDisplayName`, `sendPoll`, `leaveChat`, `startTyping`, `verifyWebhook`, `parseInbound`, and the Merry Shipmas sender report.
4. **`lib/luxor.ts`**, **`luxor/enrich.mjs`**, **`luxor/directory.mjs`**, **`luxor/image/setup.sh`**, **`luxor/image/build-template.ts`**, **`scripts/luxor-directory.ts`**.
5. **`lib/brain/`**: `templates.ts`, `intents.ts`, `onboarding.ts` (with the single `markReady`), `index.ts`, `execute.ts`. Add a flow test on the in-memory store with `geo` and `spots` mocked: onboarding, find a match, yes, simulated group with a poll.
6. **Routes**: `health`, `linq/webhook`, `brain` (POST and the GET for async messages), `turns`, `ingest/enrich`, `ingest/startups`, `cron`. The ingest logic can live in a `lib/ingest.ts` so it is testable.
7. **Page**: `app/layout.tsx` (fonts, the `/u.js` tag), `app/globals.css`, `app/page.tsx`, and components for the tester, the map (MapLibre with OpenFreeMap, locations rounded to about 1 km), and the Luxor runs panel.
8. **`scripts/seed-demo.ts`**: insert the 8 fixtures as `is_demo` users with real embeddings.
9. **`proof/`**: `shelled.md`, `luxor.md`, `linq-messages.md`, `linq-demo.md`. Write them as honest templates with the pending items marked. Do not invent share links, messages or results.
10. **`README.md`**: what Moka is, setup, env, scripts, and the manual steps above.
11. **Verify**: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, then start the dev server with no env file and walk the browser tester from START to the simulated group and poll. Check `/api/health`, `/api/turns`, and that `/api/brain` returns 429 past its limits.
12. **Finish**: update plan section 13 with the doc differences and schema additions above, then audit against plan section 12.

## Notes on the first machine

- The npm download cache was cleared with `npm cache clean --force` to free space for the install. Nothing else outside the repo was touched.
- Vendor docs were downloaded to a temporary folder that will not survive. Fetch them again from the URLs in plan section 0 if needed. The Luxor SDK README is the most useful Luxor reference: `npm view @luxorai/sandbox readme`.
