import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { getStore } from "@/lib/db";
import { leaveChat } from "@/lib/linq";
import { terminateSandbox } from "@/lib/luxor";
import { processWaitingInvites } from "@/lib/prospects";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HOUR = 3600_000;

function authorized(header: string | null): boolean {
  const secret = config.cronSecret;
  if (!secret || !header) return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Daily (Vercel Hobby runs crons once a day): expire unanswered matches,
 * leave groups a day after their poll closed, fail stuck Luxor runs, and
 * pass on map invites that were waiting.
 */
export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const store = getStore();
  const now = Date.now();
  const report = { expired: 0, closed: 0, leaveFailed: 0, runsFailed: 0, invitesOffered: 0 };

  for (const match of await store.staleMatches(new Date(now - 48 * HOUR))) {
    await store.updateMatch(match.id, { status: "expired" });
    report.expired++;
  }

  for (const match of await store.groupsToClose(new Date(now - 24 * HOUR))) {
    const chatId = match.linq_group_chat_id;
    if (chatId && !chatId.startsWith("sim:")) {
      try {
        await leaveChat(chatId);
      } catch (error) {
        // Linq only allows leaving with 4+ participants; a 2-person intro has 3. Close it anyway.
        report.leaveFailed++;
        console.warn("[cron] leave failed:", error instanceof Error ? error.message : error);
      }
    }
    await store.updateMatch(match.id, { status: "closed" });
    report.closed++;
  }

  for (const run of await store.staleRuns(new Date(now - 10 * 60_000))) {
    await store.updateRun(run.id, { status: "failed", error: "stale: closed by cron", finished_at: new Date().toISOString() });
    await terminateSandbox(run.sandbox_id);
    report.runsFailed++;
  }

  // Map invites that waited for a member's earlier intro to settle (expired above).
  report.invitesOffered = await processWaitingInvites(store).catch((error) => {
    console.error("[cron] invites failed:", error instanceof Error ? error.message : error);
    return 0;
  });

  return NextResponse.json({ ok: true, ...report });
}
