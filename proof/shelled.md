# Shelled power-up: the matcher

> **Status: PENDING.** The matcher in this repo (`lib/matcher/`) was written by Claude Code to the same spec, so the app works end to end. It was **not** written by Shelled. This file must keep saying so until the Shelled run below is done and its code is merged or compared.

## The request

Pasted into Shelled exactly as in `PLAN (2).md` section 8:

> Build `lib/matcher/index.ts` exporting `rankMatches(me: Person, candidates: Person[], purpose: 'coffee'|'cofounder'|'hiring'): Match[]` where `Person = {id, kind, purposes, pitch, enriched, lat, lng, embedding}` and `Match = {candidateId, score, rationaleForMe, rationaleForThem, opener}`.
> Score = 0.5·cosine(embedding) + 0.3·purposeFit + 0.2·distanceDecay (1 at 0 km, 0 at 15 km).
> purposeFit: cofounder → founder↔founder with complementary skills (technical vs non-technical from `enriched.skills`), hiring → founder with `enriched.hiring=true` ↔ engineer whose stack overlaps `enriched.stack`, coffee → any pair, mild boost for same industry.
> Exclude candidates beyond 15 km and anyone with the same `id`.
> Take the top 5 by score, then one LLM call (`gpt-4o-mini`, JSON mode) writes each rationale as ONE sentence under 20 words with no titles or credentials (anti-resume), plus a 2-sentence group opener that names one concrete thing they could talk about.
> Include `fixtures.ts` with 8 people and `matcher.test.ts` (vitest) asserting: hiring pairs rank a founder with hiring=true above one without; nobody beyond 15 km is returned; rationales are ≤ 20 words.
> Example: me = engineer, Rust + infra, Palo Alto, purpose hiring; candidates include a Mountain View founder hiring infra engineers and an SF founder not hiring → the Mountain View founder ranks first.

> **Since the spec above:** the score now adds personality from the onboarding vibe check: 0.4·cosine + 0.25·purposeFit + 0.15·distanceDecay + 0.2·compatibility (`lib/personality.ts`). This change was also made by Claude Code, not Shelled.

## Shelled share link or screenshot

- [ ] PENDING: paste the share link here (also set `SHELLED_SHARE_URL` so the companion page links it).

## Where Shelled's code landed

- [ ] PENDING: commit or PR link.
- [ ] PENDING: how it compares with the current `lib/matcher/index.ts` (same tests? `npm test -- lib/matcher`).

## What worked

- [ ] PENDING: fill in after the run.

## Where it got stuck

- [ ] PENDING: what went wrong, with steps to reproduce.

## How the matcher is used

`lib/brain/index.ts` calls `rankMatches` for every `find_match` intent, from both iMessage and the browser tester (`/api/brain`). Without an OpenAI key the matcher writes template rationales, so the tests and the tester run offline. Rationales complete "<first name> is …", and the opener uses `{me}` and `{them}`, which `lib/brain/templates.ts` fills with first names.

## Private form

- [ ] PENDING: "I built with Shelled" form submitted (at least 10 characters per answer).
