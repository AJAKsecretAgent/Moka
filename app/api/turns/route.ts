import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { redact } from "@/lib/redact";

export const dynamic = "force-dynamic";

/** The last 50 turns on both channels, redacted. Never returns sender keys. */
export async function GET() {
  const store = getStore();
  const [turns, names] = await Promise.all([store.recentTurns(50), store.knownNames()]);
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
