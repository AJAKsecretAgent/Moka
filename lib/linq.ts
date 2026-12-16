// Linq partner API (iMessage). Every outbound message goes through
// `guardedSend`, which takes one message from the event budget first.
// Facts checked against the Linq docs are listed in HANDOFF.md.

import { createHmac, timingSafeEqual } from "node:crypto";
import { config, linqConfigured } from "./config";
import type { Store } from "./db";

const BASE = "https://api.linqapp.com/api/partner";
export const PROACTIVE_SHARE = 0.85;

export class LinqError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | null,
    readonly retryAfter: number | null,
  ) {
    super(message);
  }
}

export class BudgetRefused extends Error {
  constructor(readonly sendClass: SendClass) {
    super(`linq budget refused a ${sendClass} send`);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!config.linqApiKey) throw new LinqError("LINQ_API_KEY is not set", 0, null, null);
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.linqApiKey}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const error = (parsed as { error?: { code?: number; message?: string }; code?: number; message?: string } | null) ?? {};
    const code = error.error?.code ?? error.code ?? null;
    const message = error.error?.message ?? error.message ?? text.slice(0, 200);
    const retry = Number(response.headers.get("retry-after"));
    throw new LinqError(`linq ${method} ${path} ${response.status}: ${message}`, response.status, code, Number.isFinite(retry) ? retry : null);
  }
  return parsed as T;
}

const textParts = (value: string) => ({ parts: [{ type: "text", value }] });

// ------------------------------------------------------------- budget

/** `reply` answers an inbound message; `proactive` is anything Moka starts. */
export type SendClass = "reply" | "proactive";

/**
 * Takes one message from the budget, then runs `fn`. Proactive sends stop
 * at 85% of the cap and everything stops at the cap. Refusals are logged
 * and thrown as BudgetRefused.
 */
export async function guardedSend<T>(store: Store, sendClass: SendClass, fn: () => Promise<T>): Promise<T> {
  const cap = config.linqBudgetCap;
  const limit = sendClass === "proactive" ? Math.floor(cap * PROACTIVE_SHARE) : cap;
  const ok = await store.reserveSend(config.linqBudgetMode, limit);
  if (!ok) {
    console.warn(`[linq] budget refused a ${sendClass} send (mode ${config.linqBudgetMode}, limit ${limit} of ${cap})`);
    throw new BudgetRefused(sendClass);
  }
  return fn();
}

// ---------------------------------------------------------------- API

type ChatResponse = { chat?: { id?: string }; id?: string };

/** Sends one text to an existing chat. */
export async function sendMessage(chatId: string, text: string): Promise<void> {
  await call("POST", `/v3/chats/${encodeURIComponent(chatId)}/messages`, { message: textParts(text) });
}

/**
 * Opens (or reuses) a chat with the given handles and sends the first
 * message. The first message of a chat cannot contain URLs.
 */
export async function createChat(to: string[], firstMessage: string): Promise<string> {
  if (!config.linqFromNumber) throw new LinqError("LINQ_FROM_NUMBER is not set", 0, null, null);
  const response = await call<ChatResponse>("POST", "/v3/chats", {
    from: config.linqFromNumber,
    to,
    message: textParts(stripUrls(firstMessage)),
  });
  const id = response?.chat?.id ?? response?.id;
  if (!id) throw new LinqError("linq create chat returned no chat id", 200, null, null);
  return id;
}

/** A group with both people and the line. Returns the group's chat id. */
export async function createGroup(a: string, b: string, opener: string): Promise<string> {
  return createChat([a, b], opener);
}

export async function setDisplayName(chatId: string, displayName: string): Promise<void> {
  await call("PUT", `/v3/chats/${encodeURIComponent(chatId)}`, { display_name: displayName.slice(0, 60) });
}

/** Polls have no question field; the message before the poll has to say what it is for. */
export async function sendPoll(chatId: string, options: string[], idempotencyKey: string): Promise<void> {
  if (options.length < 2) throw new LinqError("a poll needs at least 2 options", 0, null, null);
  await call("POST", `/v3/chats/${encodeURIComponent(chatId)}/polls`, {
    poll: { options: options.map((text) => ({ text })), idempotency_key: idempotencyKey },
  });
}

/** Linq only allows leaving with 4 or more active participants; callers treat failure as done. */
export async function leaveChat(chatId: string): Promise<void> {
  await call("POST", `/v3/chats/${encodeURIComponent(chatId)}/leave`);
}

/** Best effort: typing never blocks a reply. */
export async function startTyping(chatId: string): Promise<void> {
  if (!linqConfigured()) return;
  try {
    await call("POST", `/v3/chats/${encodeURIComponent(chatId)}/typing`);
  } catch (error) {
    console.warn("[linq] typing failed:", error instanceof Error ? error.message : error);
  }
}

/** Cheap authenticated call for /api/health. */
export async function linqReachable(): Promise<boolean> {
  if (!linqConfigured()) return false;
  try {
    await call("GET", "/v3/phone_numbers");
    return true;
  } catch {
    return false;
  }
}

export function stripUrls(text: string): string {
  return text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "").replace(/\s{2,}/g, " ").trim();
}

// ------------------------------------------------------------ webhook

const TOLERANCE_S = 5 * 60;

/**
 * Standard Webhooks verification: HMAC-SHA256 over `${id}.${timestamp}.${body}`
 * keyed with the base64 secret after `whsec_`, compared in constant time
 * against each `v1,<sig>` entry. Rejects anything older than 5 minutes.
 * With no secret configured, every request is rejected.
 */
export function verifyWebhook(rawBody: string, headers: Headers, secret = config.linqWebhookSecret, nowS = Date.now() / 1000): boolean {
  if (!secret) return false;
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!id || !timestamp || !signatures) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowS - ts) > TOLERANCE_S) return false;
  let key: Buffer;
  try {
    key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  } catch {
    return false;
  }
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest();
  for (const entry of signatures.split(" ")) {
    const [version, signature] = entry.split(",", 2);
    if (version !== "v1" || !signature) continue;
    const given = Buffer.from(signature, "base64");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

export type Inbound = {
  eventType: string;
  messageId: string;
  chatId: string;
  isGroup: boolean;
  sender: string;
  fromMe: boolean;
  text: string;
  mediaCount: number;
};

type Part = { type?: string; value?: string; url?: string };

function joinParts(parts: unknown): { text: string; mediaCount: number } {
  const list = Array.isArray(parts) ? (parts as Part[]) : [];
  const text = list
    .filter((part) => part?.type === "text" && typeof part.value === "string")
    .map((part) => part.value as string)
    .join("\n")
    .trim();
  return { text, mediaCount: list.filter((part) => part?.type === "media").length };
}

/**
 * Normalises a `message.received` webhook for API versions 2026-02-03 and
 * 2025-01-01. Returns null for any other event or a malformed payload.
 */
export function parseInbound(body: unknown): Inbound | null {
  if (!body || typeof body !== "object") return null;
  const envelope = body as { event_type?: string; type?: string; data?: Record<string, unknown> };
  const eventType = envelope.event_type ?? envelope.type ?? "";
  if (eventType !== "message.received" || !envelope.data) return null;
  const data = envelope.data as Record<string, unknown> & {
    chat?: { id?: string; is_group?: boolean };
    sender_handle?: { handle?: string; is_me?: boolean };
    message?: { id?: string; parts?: unknown };
  };

  if (data.chat && typeof data.chat === "object") {
    // 2026-02-03
    const { text, mediaCount } = joinParts(data.parts);
    const messageId = typeof data.id === "string" ? data.id : "";
    const chatId = data.chat.id ?? "";
    const sender = data.sender_handle?.handle ?? "";
    if (!messageId || !chatId || !sender) return null;
    return {
      eventType,
      messageId,
      chatId,
      isGroup: Boolean(data.chat.is_group),
      sender,
      fromMe: Boolean(data.sender_handle?.is_me) || data.direction === "outbound",
      text,
      mediaCount,
    };
  }

  // 2025-01-01
  const { text, mediaCount } = joinParts(data.message?.parts);
  const messageId = data.message?.id ?? "";
  const chatId = typeof data.chat_id === "string" ? data.chat_id : "";
  const sender = typeof data.from === "string" ? data.from : "";
  if (!messageId || !chatId || !sender) return null;
  return {
    eventType,
    messageId,
    chatId,
    isGroup: Boolean(data.is_group),
    sender,
    fromMe: Boolean(data.is_from_me),
    text,
    mediaCount,
  };
}

// ------------------------------------------------------- Merry Shipmas

/** Reports one unique sender to the Merry Shipmas counter, exactly as the starter kit does. */
export async function reportUniqueSender(sender: string): Promise<void> {
  const key = config.msIngestKey;
  const project = config.msProjectId;
  if (!key || !project) return;
  try {
    const digest = createHmac("sha256", key).update(`${project}:linq:${sender}`).digest("hex");
    await fetch("https://app.merryshipmas.com/api/v1/public/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MS-Ingest-Key": key },
      body: JSON.stringify({ project_id: project, channel: "linq", hashed_person_id: `u_${digest.slice(0, 24)}` }),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    console.warn("[ms] sender report failed:", error instanceof Error ? error.message : error);
  }
}
