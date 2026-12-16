import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";
import { executeActions, sendReplies } from "@/lib/brain/execute";
import { handleTurn } from "@/lib/brain";
import { enrichAvailable } from "@/lib/config";
import { getStore } from "@/lib/db";
import { BudgetRefused, guardedSend, parseInbound, reportUniqueSender, sendMessage, startTyping, verifyWebhook, type Inbound } from "@/lib/linq";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Linq inbound. Verifies the Standard Webhooks signature (no secret, no
 * entry), answers 200 at once and does the work in waitUntil, because Linq
 * waits only 10 seconds and delivers at least once. Dedupe is the unique
 * index on turns.linq_message_id.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyWebhook(raw, request.headers)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const inbound = parseInbound(body);
  // Other events, and our own outbound echoes, are acknowledged and ignored.
  if (!inbound || inbound.fromMe) return NextResponse.json({ ok: true, ignored: true });
  waitUntil(process(inbound).catch((error) => console.error("[webhook] failed:", error)));
  return NextResponse.json({ ok: true });
}

async function process(inbound: Inbound): Promise<void> {
  const store = getStore();
  void startTyping(inbound.chatId);
  const result = await handleTurn(
    store,
    {
      channel: "imessage",
      senderKey: inbound.sender,
      text: inbound.text,
      chatId: inbound.chatId,
      isGroup: inbound.isGroup,
      messageId: inbound.messageId,
    },
    { enrichGate: async () => enrichAvailable() },
  );
  if (result.duplicate) return;
  if (result.isNew) await reportUniqueSender(inbound.sender);

  if (inbound.isGroup || !result.user) {
    for (const text of result.replies) {
      try {
        await guardedSend(store, "reply", () => sendMessage(inbound.chatId, text));
        await store.insertTurn({
          user_id: result.user?.id ?? null,
          channel: "imessage",
          direction: "out",
          body: text,
          linq_chat_id: inbound.chatId,
          linq_message_id: null,
        });
      } catch (error) {
        if (!(error instanceof BudgetRefused)) console.error("[webhook] group reply failed:", error);
      }
    }
    return;
  }

  const ctx = { store, user: result.user, chatId: inbound.chatId };
  await sendReplies(ctx, result.replies);
  await executeActions(ctx, result.actions);
}
