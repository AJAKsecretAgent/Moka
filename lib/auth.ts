// Sign-in for the site. Moka knows people by the phone they text from, so
// there is no password and no email: text "login" and Moka replies with a
// one-time link; opening it and pressing the button sets a session cookie.
//
// Both the link and the cookie are HMAC-signed strings, so neither needs a
// table. A link works once (the first use is counted in `rate_limits`) and
// for 15 minutes. A session lasts 30 days.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "./config";
import type { Store } from "./db";

export const SESSION_COOKIE = "moka_session";
export const LOGIN_TTL_MS = 15 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LOGIN_TOKEN = new RegExp(`^(${UUID})\\.([0-9a-z]{1,12})\\.([0-9a-f]{12})\\.([0-9a-f]{40})$`);
const SESSION_TOKEN = new RegExp(`^(${UUID})\\.([0-9a-z]{1,12})\\.([0-9a-f]{40})$`);

/**
 * AUTH_SECRET, else MS_HASH_SECRET. Outside production a fixed dev key
 * keeps local work going; in production a missing secret turns sign-in off
 * instead of signing with something guessable.
 */
function secret(): string | null {
  const value = config.authSecret;
  if (value) return value;
  return process.env.NODE_ENV === "production" ? null : "moka-dev-auth-secret";
}

export function authConfigured(): boolean {
  return secret() !== null;
}

function sign(purpose: "login" | "session" | "remove", payload: string): string | null {
  const key = secret();
  return key ? createHmac("sha256", key).update(`${purpose}:${payload}`).digest("hex").slice(0, 40) : null;
}

function matches(given: string, expected: string | null): boolean {
  if (!expected || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

function seconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

// ------------------------------------------------------------ login link

/** A one-time token for `userId`, or null when sign-in is not configured. */
export function loginToken(userId: string, now = new Date()): string | null {
  const payload = `${userId}.${(seconds(now) + LOGIN_TTL_MS / 1000).toString(36)}.${randomBytes(6).toString("hex")}`;
  const signature = sign("login", payload);
  return signature ? `${payload}.${signature}` : null;
}

export type LoginClaim = { userId: string; expiresAt: Date; signature: string };

/** Checks the signature and the expiry. Does not use the token up. */
export function readLoginToken(token: string, now = new Date()): LoginClaim | null {
  const parts = LOGIN_TOKEN.exec(token);
  if (!parts) return null;
  const [, userId, expiry, nonce, signature] = parts;
  if (!matches(signature, sign("login", `${userId}.${expiry}.${nonce}`))) return null;
  const expiresAt = new Date(Number.parseInt(expiry, 36) * 1000);
  return expiresAt.getTime() > now.getTime() ? { userId, expiresAt, signature } : null;
}

/**
 * Uses a login token up and returns its user id, or null when it is
 * forged, expired or was already used. The count is atomic in Postgres
 * (`rate_limit_hit`), so two requests racing on one link cannot both win.
 */
export async function redeemLoginToken(store: Store, token: string, now = new Date()): Promise<string | null> {
  const claim = readLoginToken(token, now);
  if (!claim) return null;
  const uses = await store.rateLimitHit(`login:${claim.signature}`, claim.expiresAt);
  return uses === 1 ? claim.userId : null;
}

/** The link Moka texts back, or null when sign-in is not configured. */
export function loginUrl(userId: string, now = new Date()): string | null {
  const token = loginToken(userId, now);
  if (!token) return null;
  // An absolute URL even locally, so the public /api/turns feed always redacts it to its host.
  const base = config.appUrl ?? `http://localhost:${process.env.PORT ?? 3000}`;
  return `${base}/login/${token}`;
}

/** "login", "log in", "sign in", "sign me in", "login link". */
export const LOGIN_WORDS = /^(log ?in|sign ?in|sign me in|log me in|(log|sign) ?in link)[.!?]*$/i;

// ---------------------------------------------------------------- session

/** The cookie value for a signed-in user, or null when sign-in is not configured. */
export function sessionToken(userId: string, now = new Date()): string | null {
  const payload = `${userId}.${(seconds(now) + SESSION_TTL_MS / 1000).toString(36)}`;
  const signature = sign("session", payload);
  return signature ? `${payload}.${signature}` : null;
}

/** The user id when the cookie value is genuine and not expired, otherwise null. */
export function userIdFromSession(value: string | undefined | null, now = new Date()): string | null {
  const parts = value ? SESSION_TOKEN.exec(value) : null;
  if (!parts) return null;
  const [, userId, expiry, signature] = parts;
  if (!matches(signature, sign("session", `${userId}.${expiry}`))) return null;
  return Number.parseInt(expiry, 36) * 1000 > now.getTime() ? userId : null;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  };
}

/**
 * True unless the browser says a form post came from another site. Keeps
 * someone else's page from signing a visitor in or out behind their back.
 */
export function sameOrigin(request: Request): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    return host === request.headers.get("host") || host === new URL(request.url).host;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- remove link

const REMOVE_TOKEN = new RegExp(`^(${UUID})\\.([0-9a-f]{40})$`);

/**
 * The token in an invite email's "remove me" link: the pin's id and an
 * HMAC of it. It has no expiry, because the email can be read months
 * later, and using it twice does no harm.
 */
export function removeToken(prospectId: string): string | null {
  const signature = sign("remove", prospectId);
  return signature ? `${prospectId}.${signature}` : null;
}

export function readRemoveToken(token: string): string | null {
  const parts = REMOVE_TOKEN.exec(token);
  if (!parts) return null;
  const [, prospectId, signature] = parts;
  return matches(signature, sign("remove", prospectId)) ? prospectId : null;
}
