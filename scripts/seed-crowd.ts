// Grows the demo pool: N demo profiles (556 by default), each made by a
// real onboarding chat with Moka's brain, answered from one company's
// public yc-oss listing. See lib/crowd.ts for what these are and are not.
//
// Usage: npm run seed:crowd            # 556 profiles
//        npm run seed:crowd -- 100     # another size
//
// With Supabase configured the profiles are saved (re-running updates them
// in place). Without it this is a dry run: the chats happen, nothing is kept.
// Places are looked up through Nominatim at 1 request per second, so a
// first full run takes a few minutes.

import { openaiConfigured, supabaseConfigured } from "../lib/config";
import { chatWithMoka, demoProfile, pickPersonas, YC_LIST, type YcCompany } from "../lib/crowd";
import { getStore, MemoryStore } from "../lib/db";

async function main() {
  const target = Number(process.argv[2] ?? 556);
  if (!Number.isInteger(target) || target < 1 || target > 2000) throw new Error("Usage: npm run seed:crowd -- [count, 1 to 2000]");
  const save = supabaseConfigured();
  if (!save) console.warn("No SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY: dry run, nothing is saved.");
  if (!openaiConfigured()) console.warn("No OPENAI_API_KEY: using the local embedding. Re-run with a key before going live.");

  console.log(`fetching ${YC_LIST} ...`);
  const response = await fetch(YC_LIST, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`yc list ${response.status}`);
  const personas = pickPersonas((await response.json()) as YcCompany[]);
  console.log(`${personas.length} usable listings; making ${target} demo profiles`);

  const scratch = new MemoryStore(); // where the chats happen
  const store = save ? getStore() : null;
  const counts = { inserted: 0, updated: 0, founder: 0, engineer: 0 };
  const skipped = new Map<string, number>();
  const cities = new Set<string>();
  let sample: string | null = null;
  let done = 0;

  for (const persona of personas) {
    if (done >= target) break;
    const chat = await chatWithMoka(scratch, persona);
    if (!chat.ok) {
      const reason = chat.reason.replace(/:.*/, "");
      skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
      continue;
    }
    const profile = await demoProfile(chat.user, persona);
    if (store) {
      const existing = await store.getUserBySender(persona.senderKey);
      if (existing && !existing.is_demo) throw new Error(`${persona.senderKey} exists and is not a demo profile; refusing to touch it`);
      if (existing) {
        const fields: Record<string, unknown> = { ...profile };
        delete fields.sender_key; // the key never changes
        await store.updateUser(existing.id, fields);
        counts.updated += 1;
      } else {
        await store.createUser(profile);
        counts.inserted += 1;
      }
    }
    done += 1;
    counts[chat.user.kind === "engineer" ? "engineer" : "founder"] += 1;
    if (chat.user.city) cities.add(chat.user.city);
    sample ??= chat.transcript.map((line) => `  ${line.from === "moka" ? "Moka" : "them"}: ${line.text.replace(/\n+/g, " ")}`).join("\n");
    if (done % 50 === 0) console.log(`${done}/${target} ...`);
  }

  console.log(`\nfirst chat:\n${sample ?? "  (none)"}\n`);
  console.log(`${done} demo profiles: ${counts.founder} founders, ${counts.engineer} engineers, ${cities.size} cities`);
  if (skipped.size) console.log(`skipped: ${[...skipped].map(([reason, count]) => `${count} ${reason}`).join(", ")}`);
  console.log(save ? `saved: ${counts.inserted} inserted, ${counts.updated} updated` : "dry run: nothing saved");
  if (done < target) {
    console.error(`only ${done} of ${target} could be made`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
