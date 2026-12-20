// Reports every real iMessage sender already in Supabase to the Merry Shipmas
// unique-user counter. The live webhook only reports a sender on their first
// text, so anyone who texted before MS_INGEST_KEY and MS_PROJECT_ID were set
// was never counted. The hash is the same one lib/linq.ts sends, and the
// counter dedupes on it, so running this twice changes nothing.
//
//   npm run ms:backfill            dry run: counts who would be reported
//   npm run ms:backfill -- --send  reports them
//
// Only real people: iMessage users with a phone-number sender, never demo
// profiles, web tester sessions or local made-up members.

import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const send = process.argv.includes("--send");
const need = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`${name} is not set. Add it to .env.local (it is in Vercel → Settings → Environment Variables).`);
    process.exit(1);
  }
  return value;
};

const supabaseUrl = need("SUPABASE_URL");
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || need("SUPABASE_SECRET_KEY");
const ingestKey = send ? need("MS_INGEST_KEY") : process.env.MS_INGEST_KEY?.trim();
const projectId = send ? need("MS_PROJECT_ID") : process.env.MS_PROJECT_ID?.trim();

const db = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
const { data, error } = await db.from("users").select("sender_key").eq("channel", "imessage").eq("is_demo", false);
if (error) throw new Error(`could not read users: ${error.message}`);

const senders = [...new Set((data ?? []).map((row) => String(row.sender_key)).filter((key) => /^\+\d{8,15}$/.test(key)))];
console.log(`${senders.length} real iMessage senders in Supabase.`);
if (!send) {
  console.log(`Dry run. MS_INGEST_KEY ${ingestKey ? "set" : "missing"}, MS_PROJECT_ID ${projectId ? "set" : "missing"}. Add --send to report them.`);
}

let ok = 0;
for (const sender of send ? senders : []) {
  const digest = createHmac("sha256", ingestKey!).update(`${projectId}:linq:${sender}`).digest("hex");
  const response = await fetch("https://app.merryshipmas.com/api/v1/public/users", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MS-Ingest-Key": ingestKey! },
    body: JSON.stringify({ project_id: projectId, channel: "linq", hashed_person_id: `u_${digest.slice(0, 24)}` }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  }).catch((reason: unknown) => reason as Error);
  if (response instanceof Error) console.warn(`  failed: ${response.message}`);
  else if (!response.ok) console.warn(`  failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
  else ok++;
}
if (send) console.log(`Reported ${ok} of ${senders.length}. Phone numbers never left this machine; only the hashes were sent.`);
