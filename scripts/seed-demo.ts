// Inserts (or refreshes) the 8 fixtures as is_demo profiles, with real
// embeddings when OPENAI_API_KEY is set. The browser tester matches web
// users only against these. Usage: npm run seed:demo

import { openaiConfigured, supabaseConfigured } from "../lib/config";
import { getStore } from "../lib/db";
import { embed } from "../lib/llm";
import { FIXTURES, profileWords } from "../lib/matcher/fixtures";

async function main() {
  if (!supabaseConfigured()) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the in-memory store seeds itself)");
  if (!openaiConfigured()) console.warn("No OPENAI_API_KEY: seeding with the local embedding. Re-run with a key before going live.");
  const store = getStore();
  for (const fixture of FIXTURES) {
    const senderKey = `demo:${fixture.name.toLowerCase()}`;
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
    if (existing) await store.updateUser(existing.id, fields);
    else await store.createUser({ channel: "imessage", sender_key: senderKey, ...fields });
    console.log(`${existing ? "updated" : "inserted"} ${fixture.name} (${fixture.kind}, ${fixture.city})`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
