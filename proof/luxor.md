# Luxor power-up: the browser agent

Moka needs a browser to build a profile without asking for one: a Luxor sandbox reads the user's site (and up to 3 about/team/careers/jobs pages), and a second job reads company sites for the startup map. The sandbox never sees the OpenAI key; it posts page text back and the app does the extraction.

> **Status: code done, no live run recorded yet.** Fill in the "Recorded runs" section after the first real run. Do not paste results that did not happen.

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

- [ ] PENDING: network mode seen on the first run (`FULL` or `RESTRICTED`).
- [ ] PENDING: credit balance after signing up.

## Recorded runs

- [ ] PENDING: run id, kind, target, status, pages, duration, sandbox id (from the panel or the `luxor_runs` table).
