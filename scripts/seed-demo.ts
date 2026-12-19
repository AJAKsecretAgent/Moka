// Inserts (or refreshes) the demo profiles as is_demo users: the 8 fixtures
// plus the 567-person pool in lib/matcher/demoPool.ts, with real embeddings
// when OPENAI_API_KEY is set. The browser tester matches web users only
// against these; people texting the line are never offered one.
// Usage: npm run seed:demo            (fixtures and pool)
//        npm run seed:demo -- --fixtures   (the 8 fixtures only)

import { openaiConfigured, supabaseConfigured } from "../lib/config";
import { getStore } from "../lib/db";
import { embed } from "../lib/llm";
import { demoPool, poolSenderKey } from "../lib/matcher/demoPool";
import { FIXTURES, profileWords, type Fixture } from "../lib/matcher/fixtures";

const CONCURRENCY = 8;

async function main() {
  if (!supabaseConfigured()) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the in-memory store seeds itself)");
  if (!openaiConfigured()) console.warn("No OPENAI_API_KEY: seeding with the local embedding. Re-run with a key before going live.");
  const store = getStore();
  const fixturesOnly = process.argv.includes("--fixtures");
  const jobs: { fixture: Fixture; senderKey: string }[] = [
    ...FIXTURES.map((fixture) => ({ fixture, senderKey: `demo:${fixture.name.toLowerCase()}` })),
    ...(fixturesOnly ? [] : demoPool().map((fixture, index) => ({ fixture, senderKey: poolSenderKey(index) }))),
  ];

  let inserted = 0;
  let updated = 0;
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const { fixture, senderKey } = jobs[next++];
      const embedding = await embed(profileWords(fixture.kind, fixture.pitch, fixture.enriched));
      const fields = {
        display_name: fixture.name,
        kind: fixture.kind,
        purposes: fixture.purposes,
        pitch: fixture.pitch,
        enriched: fixture.enriched,
        personality: fixture.personality ?? null,
        city: fixture.city,
        lat: fixture.lat,
        lng: fixture.lng,
        onboarding_step: "ready" as const,
        embedding,
        opted_in_at: new Date().toISOString(),
        is_demo: true,
      };
      const existing = await store.getUserBySender(senderKey);
      if (existing) {
        await store.updateUser(existing.id, fields);
        updated++;
      } else {
        await store.createUser({ channel: "imessage", sender_key: senderKey, ...fields });
        inserted++;
      }
      if ((inserted + updated) % 50 === 0) console.log(`${inserted + updated}/${jobs.length}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`done: ${inserted} inserted, ${updated} updated, ${jobs.length} demo profiles in total`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
