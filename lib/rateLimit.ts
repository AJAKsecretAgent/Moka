// Limits for the public /api/brain route (PLAN section 7). Counts live in
// the `rate_limits` table (or the in-memory store) in fixed windows, with
// IPs hashed before they are stored.

import { createHmac } from "node:crypto";
import { config } from "./config";
import type { Store } from "./db";

export const LIMITS = {
  maxChars: 500,
  turnsPerSessionPerHour: 30,
  turnsPerIpPerHour: 60,
  enrichPerSession: 1,
  enrichPerIpPerDay: 3,
  enrichTotalPerDay: 20,
} as const;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Long enough to mean "ever" for a session. */
const FOREVER = new Date(0);

function windowStart(size: number, now = Date.now()): Date {
  return new Date(Math.floor(now / size) * size);
}

export function hashIp(ip: string): string {
  return createHmac("sha256", config.msHashSecret ?? "moka-ip").update(ip).digest("hex").slice(0, 32);
}

/** First address in x-forwarded-for, else x-real-ip, else "unknown". */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

export type LimitResult = { ok: true } | { ok: false; message: string };

/** Counts one turn for the session and the IP. */
export async function checkTurnLimits(store: Store, sessionId: string, ipHash: string): Promise<LimitResult> {
  const window = windowStart(HOUR);
  const [session, ip] = await Promise.all([
    store.rateLimitHit(`turn:session:${sessionId}`, window),
    store.rateLimitHit(`turn:ip:${ipHash}`, window),
  ]);
  if (session > LIMITS.turnsPerSessionPerHour || ip > LIMITS.turnsPerIpPerHour) {
    return { ok: false, message: "That's a lot of messages. Give it an hour and try again." };
  }
  return { ok: true };
}

/**
 * Counts one Luxor job for the session, the IP and the day. Returns false
 * when any limit is already used up; the caller then asks for a one-line
 * pitch instead of reading the site.
 */
export async function takeEnrichSlot(store: Store, sessionId: string, ipHash: string): Promise<boolean> {
  const day = windowStart(DAY);
  const [session, ip, total] = await Promise.all([
    store.rateLimitHit(`enrich:session:${sessionId}`, FOREVER),
    store.rateLimitHit(`enrich:ip:${ipHash}`, day),
    store.rateLimitHit("enrich:total", day),
  ]);
  return session <= LIMITS.enrichPerSession && ip <= LIMITS.enrichPerIpPerDay && total <= LIMITS.enrichTotalPerDay;
}
