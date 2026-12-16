import { NextResponse } from "next/server";
import { executeActions, sendReplies } from "@/lib/brain/execute";
import { handleTurn } from "@/lib/brain";
import { enrichAvailable } from "@/lib/config";
import { getStore } from "@/lib/db";
import { checkTurnLimits, clientIp, hashIp, LIMITS, takeEnrichSlot } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
// Starting a Luxor job (create + upload + detached exec) can take a while.
export const maxDuration = 60;

const SESSION = /^[A-Za-z0-9_-]{8,64}$/;

function tooMany(message: string) {
  return NextResponse.json({ error: message }, { status: 429 });
}

/**
 * The browser tester. Same brain as iMessage; web users match only demo
 * profiles and every action that would text someone is simulated.
 */
export async function POST(request: Request) {
  let body: { sessionId?: unknown; text?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send JSON: {sessionId, text}" }, { status: 400 });
  }
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!SESSION.test(sessionId)) return NextResponse.json({ error: "sessionId must be 8-64 letters, digits, - or _" }, { status: 400 });
  if (!text) return NextResponse.json({ error: "text is empty" }, { status: 400 });
  if (text.length > LIMITS.maxChars) return tooMany(`Keep it under ${LIMITS.maxChars} characters.`);

  const store = getStore();
  const ipHash = hashIp(clientIp(request.headers));
  const limit = await checkTurnLimits(store, sessionId, ipHash);
  if (!limit.ok) return tooMany(limit.message);

  const result = await handleTurn(
    store,
    { channel: "web", senderKey: `web:${sessionId}`, text },
    { enrichGate: async () => enrichAvailable() && (await takeEnrichSlot(store, sessionId, ipHash)) },
  );
  const user = result.user!;
  const ctx = { store, user };
  await sendReplies(ctx, result.replies);
  const simulated = await executeActions(ctx, result.actions);

  // Everything sent so far (replies and simulated messages) is in the turns
  // table; the cursor lets the tester fetch only what arrives later.
  const outbound = await store.outboundAfter(user.id, result.turnId ?? 0);
  const cursor = outbound.reduce((max, turn) => Math.max(max, turn.id), result.turnId ?? 0);
  const extra = outbound.map((turn) => turn.body).filter((line) => !result.replies.includes(line) && !line.startsWith("["));

  return NextResponse.json({
    replies: [...result.replies, ...extra],
    simulated,
    step: (await store.getUser(user.id))?.onboarding_step ?? user.onboarding_step,
    cursor,
  });
}

/** Messages that arrived after `after` (for example "Got it, you're building ..." once Luxor is done). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("sessionId") ?? "";
  const after = Number(url.searchParams.get("after") ?? 0);
  if (!SESSION.test(sessionId) || !Number.isFinite(after)) return NextResponse.json({ error: "bad query" }, { status: 400 });
  const store = getStore();
  const user = await store.getUserBySender(`web:${sessionId}`);
  if (!user) return NextResponse.json({ messages: [], cursor: after, step: "new" });
  const turns = await store.outboundAfter(user.id, after);
  return NextResponse.json({
    messages: turns.filter((turn) => !turn.body.startsWith("[")).map((turn) => ({ id: turn.id, text: turn.body })),
    cursor: turns.reduce((max, turn) => Math.max(max, turn.id), after),
    step: user.onboarding_step,
  });
}
