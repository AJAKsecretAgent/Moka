// Personality cards: a private, no-login page per user at /card/<token>.
// The token is the user id plus an HMAC of it, so it cannot be guessed or
// forged, needs no table, and anyone the owner shares it with can open it.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config";
import { QUESTIONS, type Personality } from "./personality";
import type { Purpose, User } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function signature(userId: string): string {
  const secret = config.msHashSecret;
  const digest = secret
    ? createHmac("sha256", secret).update(`card:${userId}`).digest("hex")
    : createHash("sha256").update(`moka-card-dev:${userId}`).digest("hex"); // local dev only
  return digest.slice(0, 20);
}

export function cardToken(userId: string): string {
  return `${userId}.${signature(userId)}`;
}

/** The user id when the token is genuine, otherwise null. */
export function userIdFromCardToken(token: string): string | null {
  const [id, sig] = decodeURIComponent(token).split(".");
  if (!id || !sig || !UUID.test(id)) return null;
  const expected = Buffer.from(signature(id));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null;
}

export function cardUrl(userId: string): string {
  const base = (config.appUrl ?? "").replace(/\/+$/, "");
  return `${base}/card/${cardToken(userId)}`;
}

export type TraitBar = { left: string; right: string; value: number | null };

/** One bar per question: 0 = left answer, 1 = right answer, null = skipped. */
export function traitBars(personality: Personality | null): TraitBar[] {
  return QUESTIONS.map((question) => {
    const answer = personality?.answers[question.trait] ?? null;
    return { left: question.a, right: question.b, value: answer === "a" ? 0 : answer === "b" ? 1 : null };
  });
}

const PURPOSE_WORDS: Record<Purpose, string> = { coffee: "coffee chats", cofounder: "a cofounder", hiring: "hiring" };

/** Everything the card shows. Never the phone number, email or a personal link. */
export function cardView(user: User) {
  const firstName = user.display_name?.trim().split(/\s+/)[0] ?? null;
  const role = user.kind ?? user.enriched?.role ?? "builder";
  const kind = role.charAt(0).toUpperCase() + role.slice(1);
  return {
    name: firstName,
    kind,
    city: user.city,
    pitch: user.pitch ?? user.enriched?.one_liner ?? null,
    after: user.purposes.map((purpose) => PURPOSE_WORDS[purpose]).filter(Boolean),
    archetype: user.personality?.archetype ?? null,
    summary: user.personality?.summary ?? null,
    bars: traitBars(user.personality),
    tookTest: Boolean(user.personality && !user.personality.skipped),
  };
}
