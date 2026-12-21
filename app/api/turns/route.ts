import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { redact } from "@/lib/redact";

export const dynamic = "force-dynamic";

/**
 * The redacted mirror the Linq challenge asks for: the latest turns on both
 * channels with phone numbers, emails, names and links redacted. Never
 * returns sender keys or user ids.
 */
export async function GET() {
  const store = getStore();
  const [turns, names] = await Promise.all([store.recentTurns(10), store.knownNames()]);
  return NextResponse.json({
    turns: turns.map((turn) => ({
      id: turn.id,
      channel: turn.channel,
      direction: turn.direction,
      body: redact(turn.body, names),
      at: turn.created_at,
    })),
  });
}
