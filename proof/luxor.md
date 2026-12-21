# Luxor power-up: the browser agent

Moka needs a browser to build a profile without asking for one: a Luxor sandbox reads the user's site (and up to 3 about/team/careers/jobs pages), and a second job reads company sites for the startup map. The sandbox never sees the OpenAI key; it posts page text back and the app does the extraction.

> **Status: live.** Three real sandbox runs are recorded below. The companion page at https://moka-rose.vercel.app shows the latest runs in its "Live Luxor runs" panel.

## Code

| File | Runs where | What it does |
|---|---|---|
| `lib/luxor.ts` | Vercel | `startEnrichJob` creates the sandbox, uploads `enrich.mjs`, starts it detached and releases the handle. `runDirectoryJob` (CLI) waits for the directory script and always closes its sandbox. `terminateSandbox` closes by id. |
| `luxor/enrich.mjs` | inside the sandbox | Playwright + Chromium if the image has them, plain `fetch` otherwise. Posts `{run_id, ok, title, description, pages, text ≤ 20k chars, duration_ms}` to `/api/ingest/enrich`; on failure posts `{ok:false, error}` and exits non-zero. |
| `luxor/directory.mjs` | inside the sandbox | Reads `companies.json` (written by the launcher), visits each site, posts batches of 5 to `/api/ingest/startups`. |
| `luxor/image/setup.sh`, `luxor/image/build-template.ts` | Luxor template build | Node 22, Playwright and Chromium. Luxor builds from a `TemplateSpec` with a Git context, not a Dockerfile. |
| `lib/ingest.ts` | Vercel | One `gpt-4o-mini` call per site → `{one_liner, industry, stage, hiring, stack, skills, founders}`, then `markReady`, the "Got it, you're building …" text, and the sandbox is closed. |

Inputs reach the sandbox as env vars (`ENRICH_URL`, `RUN_ID`, `INGEST_URL`, `INGEST_TOKEN`), never argv or a shell string. The egress allow-list is the user's host, its apex, `**.<apex>` (wildcards never match the apex) and the app's host.

Backstops so no sandbox outlives its job: `maxDurationMs` of 5 minutes, the stale-run check when the user next texts (a run `running` for more than 5 minutes is failed and its sandbox closed), the ingest route closing the sandbox, and the daily cron.

## Reproduce a run

1. Set `LUXOR_AUTH_TOKEN`, `INGEST_TOKEN` (any long random string, the same in Vercel), `APP_URL` (the public https URL; a sandbox cannot reach localhost), Supabase, and optionally `OPENAI_API_KEY`.
2. Optional but recommended: `REPO_URL=https://github.com/AJAKsecretAgent/Moka npm run luxor:image`, then set the printed `LUXOR_IMAGE`. Without it the script falls back to `fetch` (no JavaScript rendering).
3. Enrich: open the deployed page, use the browser tester: `START` → `engineer` → `<your site>, Palo Alto`. The "Live Luxor runs" panel shows the run move from `running` to `done` with pages and duration, and the tester shows "Got it, you're building …".
4. Directory: `npm run luxor:directory -- "Palo Alto" 25` from a machine with the same env. Startups appear on the map.

## Restricted network (check this first)

A Luxor workspace that has never bought credits gets a **restricted network**: only common developer services are reachable, so arbitrary company sites fail until credits are bought. `lib/luxor.ts` records `session.networkMode` in each run's `input.network_mode`.

- [x] 15 Dec 2026, test sandbox `01a27cf2-b923-7718-bff7-728a2fbe34ed` (closed after the test): `networkMode` = `RESTRICTED`. Reachable: github.com, registry.npmjs.org, vercel.com, api.openai.com, *.supabase.co. Not reachable (`ENOTFOUND`): example.com, www.ycombinator.com, yc-oss.github.io, *.vercel.app. Creating a sandbox with `allowDomains` naming any other site is refused: "none of the requested domains are reachable until the workspace purchases credits". No Playwright browsers in the default image.
- [x] 15 Dec 2026, after a $20 top-up (granted credits do not lift the restriction; a purchase does): test sandbox `01a27cf5-e1e6-7549-b2fa-bb1f91b8a112` (closed after the test) created with `allowDomains` [example.com, www.ycombinator.com, yc-oss.github.io, moka.vercel.app]: `networkMode` = `FULL`. All four returned 200; github.com, which was not on the list, failed with `ENOTFOUND`, so the egress allow-list is enforced.
- [x] Credit balance after signing up: $100.00 (15 Dec 2026), assigned through the Merry Shipmas event page.

## Recorded runs

From the `luxor_runs` table on the live database. Each run read a site a real person gave while joining over iMessage. All three ran with `networkMode` = `FULL`.

| Run id | Kind | Target | Status | Pages | Duration | Sandbox id | Started (UTC) |
|---|---|---|---|---|---|---|---|
| `7dba325f` | enrich | agriviz.co | done | 1 | 0.6 s | `01a27d25-d072-7c03-93dc-79b2c09cca28` | 16 Dec 2026, 04:39 |
| `6220ae5e` | enrich | dreitondynamics.com | done | 1 | 0.1 s | `01a27d30-f0cc-7672-b2f8-a6b46a25465a` | 16 Dec 2026, 04:51 |
| `54c9fc98` | enrich | leveluplearning.app | done | 2 | 0.4 s | `01a2808c-553f-79c2-8321-a854da0fd8e4` | 16 Dec 2026, 20:30 |

The panel as it looked on 20 Dec 2026:

![Live Luxor runs panel](luxor-proof.png)

No directory run (`npm run luxor:directory`) has been recorded.
