// Carries out what the brain decided. iMessage users get real Linq sends
// (each one through the budget guard); web users get their messages stored
// as outbound turns and group creation simulated, so the browser tester
// runs the same flow without spending the Linq budget.

import { config, enrichAvailable, linqConfigured } from "../config";
import type { Store } from "../db";
import {
  BudgetRefused,
  createChat,
  createGroup,
  guardedSend,
  sendMessage,
  sendPoll,
  setDisplayName,
  type SendClass,
} from "../linq";
import { startEnrichJob } from "../luxor";
import { pollOptions } from "../spots";
import type { MatchRow, User } from "../types";
import type { Action } from "./index";
import { firstName, T } from "./templates";

export type Simulated =
  | { type: "group_created"; groupName: string; members: string[]; opener: string; poll: string[] }
  | { type: "message_to_other"; to: string; text: string }
  | { type: "enrich_started"; runId: string }
  | { type: "enrich_failed"; reason: string };

const POLL_HOURS = 24;

async function logOut(store: Store, user: User | null, body: string, chatId: string | null): Promise<void> {
  await store.insertTurn({
    user_id: user?.id ?? null,
    channel: user?.channel ?? "imessage",
    direction: "out",
    body,
    linq_chat_id: chatId,
    linq_message_id: null,
  });
}

/**
 * Sends one message to a person on their own channel. Web: stored as an
 * outbound turn (the tester polls for it). iMessage: sent through the
 * budget guard to their 1:1 chat, opening one if needed. Demo profiles
 * never receive anything. Returns false when nothing was delivered.
 */
export async function deliver(store: Store, user: User, text: string, sendClass: SendClass, chatId?: string | null): Promise<boolean> {
  if (user.is_demo) return false;
  if (user.channel === "web") {
    await logOut(store, user, text, null);
    return true;
  }
  if (!linqConfigured()) {
    console.warn("[deliver] linq not configured; message logged only");
    await logOut(store, user, text, chatId ?? user.linq_chat_id);
    return false;
  }
  const target = chatId ?? user.linq_chat_id;
  try {
    if (target) {
      await guardedSend(store, sendClass, () => sendMessage(target, text));
      await logOut(store, user, text, target);
    } else {
      const opened = await guardedSend(store, sendClass, () => createChat([user.sender_key], text));
      await store.updateUser(user.id, { linq_chat_id: opened });
      await logOut(store, user, text, opened);
    }
    return true;
  } catch (error) {
    if (!(error instanceof BudgetRefused)) console.error("[deliver] send failed:", error instanceof Error ? error.message : error);
    return false;
  }
}

export type ExecContext = {
  store: Store;
  user: User;
  /** The chat the inbound message came from (iMessage only). */
  chatId?: string | null;
};

/** Sends the brain's replies back where the message came from. */
export async function sendReplies(ctx: ExecContext, replies: string[]): Promise<void> {
  for (const text of replies) await deliver(ctx.store, ctx.user, text, "reply", ctx.chatId);
}

export async function executeActions(ctx: ExecContext, actions: Action[]): Promise<Simulated[]> {
  const simulated: Simulated[] = [];
  for (const action of actions) {
    try {
      simulated.push(...(await executeOne(ctx, action)));
    } catch (error) {
      console.error(`[execute] ${action.type} failed:`, error instanceof Error ? error.message : error);
    }
  }
  return simulated;
}

async function executeOne(ctx: ExecContext, action: Action): Promise<Simulated[]> {
  const { store } = ctx;
  switch (action.type) {
    case "start_enrich": {
      const user = (await store.getUser(action.userId)) ?? ctx.user;
      try {
        if (!enrichAvailable()) throw new Error("enrichment is not configured");
        const run = await startEnrichJob(store, user);
        return [{ type: "enrich_started", runId: run.id }];
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn("[execute] enrich could not start:", reason);
        await store.updateUser(user.id, { onboarding_step: "asked_oneliner" });
        await deliver(store, user, T.enrichFailed, "reply", ctx.chatId);
        return [{ type: "enrich_failed", reason }];
      }
    }

    case "propose_to_other":
    case "notify": {
      const to = await store.getUser(action.toUserId);
      if (!to) return [];
      if (to.is_demo) return [];
      const sent = await deliver(store, to, action.text, "proactive");
      return sent && ctx.user.channel === "web"
        ? [{ type: "message_to_other", to: firstName(to.display_name) ?? "them", text: action.text }]
        : [];
    }

    case "post_spin": {
      if (!linqConfigured()) return [];
      try {
        await guardedSend(store, "reply", () => sendMessage(action.chatId, action.text));
        await logOut(store, ctx.user, action.text, action.chatId);
      } catch (error) {
        if (!(error instanceof BudgetRefused)) throw error;
      }
      return [];
    }

    case "create_group": {
      const match = await store.getMatch(action.matchId);
      if (!match) return [];
      return createGroupFor(store, match);
    }
  }
}

async function createGroupFor(store: Store, match: MatchRow): Promise<Simulated[]> {
  const [a, b] = await Promise.all([store.getUser(match.user_a), store.getUser(match.user_b)]);
  if (!a || !b) return [];
  const aName = firstName(a.display_name);
  const bName = firstName(b.display_name);
  const opener = T.groupOpener(match.opener, aName, bName);
  const groupName = T.groupName(aName, bName);
  const locA = a.lat !== null && a.lng !== null ? { lat: a.lat, lng: a.lng } : null;
  const locB = b.lat !== null && b.lng !== null ? { lat: b.lat, lng: b.lng } : null;
  // Demo profiles are re-anchored around each tester, so use the tester's own spot.
  const options = await pollOptions(store, locA, b.is_demo || a.channel === "web" ? null : locB);
  const pollClosesAt = new Date(Date.now() + POLL_HOURS * 3600_000).toISOString();

  if (a.channel === "web" || b.is_demo) {
    await store.updateMatch(match.id, { status: "grouped", linq_group_chat_id: `sim:${match.id}`, poll_closes_at: pollClosesAt });
    await logOut(store, a, `[group "${groupName}"] ${opener}`, null);
    await logOut(store, a, `[poll] ${options.join(" | ")}`, null);
    return [{ type: "group_created", groupName, members: ["you", bName ?? "them"], opener, poll: options }];
  }

  if (config.linqGroupMode === "group" && linqConfigured()) {
    try {
      // The opener and the poll follow an inbound yes, so they count as replies.
      const chatId = await guardedSend(store, "reply", () => createGroup(a.sender_key, b.sender_key, opener));
      await store.updateMatch(match.id, { status: "grouped", linq_group_chat_id: chatId });
      await logOut(store, a, opener, chatId);
      await setDisplayName(chatId, groupName).catch((error) => console.warn("[group] display name failed:", error?.message ?? error));
      try {
        await guardedSend(store, "reply", () => sendPoll(chatId, options, `moka-poll-${match.id}`));
        await store.updateMatch(match.id, { poll_closes_at: pollClosesAt });
        await logOut(store, a, `[poll] ${options.join(" | ")}`, chatId);
      } catch (error) {
        console.warn("[group] poll failed:", error instanceof Error ? error.message : error);
        // Still let the cron close the group a day later.
        await store.updateMatch(match.id, { poll_closes_at: pollClosesAt });
      }
      return [];
    } catch (error) {
      if (error instanceof BudgetRefused) return [];
      console.warn("[group] create failed, falling back to two DMs:", error instanceof Error ? error.message : error);
    }
  }

  // Two-DM fallback: each person gets the other's first name and handle (both said yes).
  await deliver(store, a, T.dmFallback(bName, b.sender_key, options), "reply");
  await deliver(store, b, T.dmFallback(aName, a.sender_key, options), "reply");
  await store.updateMatch(match.id, { status: "grouped" });
  return [];
}
