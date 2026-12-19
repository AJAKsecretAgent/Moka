import { beforeEach, describe, expect, it, vi } from "vitest";

// No network: geocoding and spots are mocked, and no keys are set.
vi.mock("./geo", () => ({ geocode: vi.fn(async () => ({ lat: 37.4419, lng: -122.143, city: "Palo Alto" })) }));
vi.mock("./spots", () => ({ pollOptions: vi.fn(async () => ["A", "B", "C"]), spin: vi.fn(async () => "A") }));

import { accountView } from "./account";
import {
  authConfigured,
  LOGIN_TTL_MS,
  LOGIN_WORDS,
  loginToken,
  loginUrl,
  readLoginToken,
  redeemLoginToken,
  sameOrigin,
  SESSION_TTL_MS,
  sessionToken,
  userIdFromSession,
} from "./auth";
import { handleTurn } from "./brain";
import { T } from "./brain/templates";
import { MemoryStore } from "./db";
import { redact } from "./redact";

for (const key of ["OPENAI_API_KEY", "LINQ_API_KEY", "LUXOR_AUTH_TOKEN", "SUPABASE_URL", "MS_HASH_SECRET"]) delete process.env[key];

const USER = "3f2b8c1e-0d4a-4b6f-9a77-1c2d3e4f5a6b";
const OTHER = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";
const NOW = new Date("2026-12-19T12:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

let store: MemoryStore;
beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret-one";
  process.env.APP_URL = "https://moka.example";
  store = new MemoryStore();
});

/** Swaps one character of the token for a different valid one. */
function tamper(token: string, index: number): string {
  const char = token[index] === "a" ? "b" : "a";
  return token.slice(0, index) + char + token.slice(index + 1);
}

describe("login tokens", () => {
  it("round-trips, and reading does not use the token up", () => {
    const token = loginToken(USER, NOW)!;
    expect(readLoginToken(token, NOW)?.userId).toBe(USER);
    expect(readLoginToken(token, later(60_000))?.userId).toBe(USER);
  });

  it("expires after 15 minutes", () => {
    const token = loginToken(USER, NOW)!;
    expect(readLoginToken(token, later(LOGIN_TTL_MS - 1000))).not.toBeNull();
    expect(readLoginToken(token, later(LOGIN_TTL_MS + 1000))).toBeNull();
  });

  it("rejects a changed user id, expiry, nonce or signature", () => {
    const token = loginToken(USER, NOW)!;
    const [, expiry, nonce] = token.split(".");
    expect(readLoginToken(token.replace(USER, OTHER), NOW)).toBeNull();
    expect(readLoginToken(token.replace(`.${expiry}.`, `.${(Number.parseInt(expiry, 36) + 9999).toString(36)}.`), NOW)).toBeNull();
    expect(readLoginToken(tamper(token, token.indexOf(nonce)), NOW)).toBeNull();
    expect(readLoginToken(tamper(token, token.length - 1), NOW)).toBeNull();
    expect(readLoginToken("", NOW)).toBeNull();
    expect(readLoginToken(`${token}.extra`, NOW)).toBeNull();
    expect(readLoginToken(encodeURIComponent(`${token}"><script>`), NOW)).toBeNull();
  });

  it("rejects a token signed with another secret", () => {
    const token = loginToken(USER, NOW)!;
    process.env.AUTH_SECRET = "test-secret-two";
    expect(readLoginToken(token, NOW)).toBeNull();
  });

  it("is different each time, even in the same second", () => {
    expect(loginToken(USER, NOW)).not.toBe(loginToken(USER, NOW));
  });

  it("can be redeemed exactly once", async () => {
    const token = loginToken(USER, NOW)!;
    expect(await redeemLoginToken(store, token, NOW)).toBe(USER);
    expect(await redeemLoginToken(store, token, NOW)).toBeNull();
    // a second link for the same person is independent
    expect(await redeemLoginToken(store, loginToken(USER, NOW)!, NOW)).toBe(USER);
  });

  it("lets only one of two racing requests in", async () => {
    const token = loginToken(USER, NOW)!;
    const results = await Promise.all([redeemLoginToken(store, token, NOW), redeemLoginToken(store, token, NOW)]);
    expect(results.filter(Boolean)).toEqual([USER]);
  });

  it("does not redeem an expired or forged token", async () => {
    const token = loginToken(USER, NOW)!;
    expect(await redeemLoginToken(store, token, later(LOGIN_TTL_MS + 1000))).toBeNull();
    expect(await redeemLoginToken(store, tamper(token, token.length - 1), NOW)).toBeNull();
    // neither attempt spent the real token
    expect(await redeemLoginToken(store, token, NOW)).toBe(USER);
  });
});

describe("sessions", () => {
  it("round-trips and lasts 30 days", () => {
    const value = sessionToken(USER, NOW)!;
    expect(userIdFromSession(value, NOW)).toBe(USER);
    expect(userIdFromSession(value, later(SESSION_TTL_MS - 1000))).toBe(USER);
    expect(userIdFromSession(value, later(SESSION_TTL_MS + 1000))).toBeNull();
  });

  it("rejects tampering, junk and a missing cookie", () => {
    const value = sessionToken(USER, NOW)!;
    expect(userIdFromSession(value.replace(USER, OTHER), NOW)).toBeNull();
    expect(userIdFromSession(tamper(value, value.length - 1), NOW)).toBeNull();
    expect(userIdFromSession(undefined, NOW)).toBeNull();
    expect(userIdFromSession("", NOW)).toBeNull();
    expect(userIdFromSession("nonsense", NOW)).toBeNull();
  });

  it("does not accept a login token as a session, or the reverse", () => {
    const login = loginToken(USER, NOW)!;
    const session = sessionToken(USER, NOW)!;
    expect(userIdFromSession(login, NOW)).toBeNull();
    expect(readLoginToken(session, NOW)).toBeNull();
    // same shape as a session, signed for login: still refused
    const [id, expiry, , signature] = login.split(".");
    expect(userIdFromSession(`${id}.${expiry}.${signature}`, NOW)).toBeNull();
  });
});

describe("configuration", () => {
  it("falls back to MS_HASH_SECRET", () => {
    delete process.env.AUTH_SECRET;
    process.env.MS_HASH_SECRET = "hash-secret";
    const token = loginToken(USER, NOW)!;
    process.env.AUTH_SECRET = "hash-secret";
    expect(readLoginToken(token, NOW)?.userId).toBe(USER);
    delete process.env.MS_HASH_SECRET;
  });

  it("turns sign-in off in production when no secret is set", () => {
    delete process.env.AUTH_SECRET;
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(authConfigured()).toBe(false);
      expect(loginToken(USER, NOW)).toBeNull();
      expect(loginUrl(USER, NOW)).toBeNull();
      expect(sessionToken(USER, NOW)).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
    // outside production a dev key keeps local work going
    expect(authConfigured()).toBe(true);
    expect(loginToken(USER, NOW)).not.toBeNull();
  });
});

describe("sameOrigin", () => {
  const request = (headers: Record<string, string>) => new Request("https://moka.example/logout", { method: "POST", headers });
  it("accepts same-site posts and refuses cross-site ones", () => {
    expect(sameOrigin(request({ origin: "https://moka.example", host: "moka.example" }))).toBe(true);
    expect(sameOrigin(request({}))).toBe(true);
    expect(sameOrigin(request({ origin: "https://evil.example", host: "moka.example" }))).toBe(false);
    expect(sameOrigin(request({ origin: "null", host: "moka.example" }))).toBe(false);
    expect(sameOrigin(request({ "sec-fetch-site": "cross-site" }))).toBe(false);
  });
});

describe("login by text", () => {
  const text = (body: string, sender = "+14155550142") =>
    handleTurn(store, { channel: "imessage", senderKey: sender, text: body, chatId: "chat-1" }, { now: NOW });

  it("matches the sign-in words and nothing longer", () => {
    for (const word of ["login", "LOGIN", "Log in", "sign in", "Sign in.", "sign me in", "login link"]) expect(word).toMatch(LOGIN_WORDS);
    for (const word of ["logins are annoying", "can't sign in to github", "I login daily", "sign"]) expect(word).not.toMatch(LOGIN_WORDS);
  });

  it("welcomes a brand-new number instead of sending a link first", async () => {
    const first = await text("login");
    expect(first.isNew).toBe(true);
    expect(first.replies).toEqual([T.welcome]);
  });

  it("replies with a link that signs that person in, once", async () => {
    await text("START");
    const reply = await text("Login");
    expect(reply.replies).toHaveLength(1);
    const url = reply.replies[0].match(/https:\/\/moka\.example\/login\/(\S+)$/);
    expect(url).not.toBeNull();
    expect(await redeemLoginToken(store, url![1], NOW)).toBe(reply.user!.id);
    expect(await redeemLoginToken(store, url![1], NOW)).toBeNull();
    // asking for a link does not disturb onboarding
    expect(reply.user?.onboarding_step).toBe("asked_kind");
  });

  it("gives each sender a link to their own account only", async () => {
    await text("START", "+14155550111");
    await text("START", "+14155550122");
    const a = await text("login", "+14155550111");
    const b = await text("login", "+14155550122");
    const tokenOf = (reply: string) => reply.split("/login/")[1];
    expect(await redeemLoginToken(store, tokenOf(a.replies[0]), NOW)).toBe(a.user!.id);
    expect(await redeemLoginToken(store, tokenOf(b.replies[0]), NOW)).toBe(b.user!.id);
    expect(a.user!.id).not.toBe(b.user!.id);
  });

  it("never posts a link into a group chat", async () => {
    await text("START");
    const group = await handleTurn(store, { channel: "imessage", senderKey: "+14155550142", text: "login", chatId: "group-1", isGroup: true });
    expect(group.replies).toEqual([]);
  });

  it("says so when sign-in is off", async () => {
    await text("START");
    delete process.env.AUTH_SECRET;
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect((await text("login")).replies).toEqual([T.loginOff]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is cut down to the host in the public turns feed", () => {
    const body = T.login(loginUrl(USER, NOW)!);
    const shown = redact(body);
    expect(shown).not.toContain(USER);
    expect(shown).not.toContain("/login/");
    expect(shown).toMatch(/moka\.example$/);
  });

  it("redacts the local link too when APP_URL is not set", () => {
    delete process.env.APP_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const url = loginUrl(USER, NOW)!;
    expect(url).toMatch(/^http:\/\/localhost:\d+\/login\//);
    expect(redact(T.login(url))).not.toContain("/login/");
  });
});

describe("account view", () => {
  it("shows the person's own profile with the phone masked", async () => {
    const created = await store.createUser({ channel: "imessage", sender_key: "+14155550142", display_name: "Jay Rao", kind: "engineer" });
    const view = await accountView(store, created);
    expect(view.signedInAs).toBe("+1••••••••42");
    expect(JSON.stringify(view)).not.toContain("4155550142");
    expect(view.name).toBe("Jay");
    expect(view.ready).toBe(false);
    expect(view.intros).toEqual([]);
    expect(view.cardPath).toMatch(/^\/card\//);
  });

  it("lists only the intros the person has been told about", async () => {
    const me = await store.createUser({ channel: "imessage", sender_key: "+14155550142", display_name: "Jay" });
    const maya = await store.createUser({ channel: "imessage", sender_key: "+14155550143", display_name: "Maya", kind: "founder" });
    const base = { purpose: "coffee" as const, score: 0.8, rationale_a: "building payroll for dental clinics", rationale_b: "an infra engineer", opener: "" };

    const offer = await store.createMatch({ ...base, user_a: me.id, user_b: maya.id });
    // I was offered Maya; Maya has heard nothing yet.
    expect((await accountView(store, me)).intros).toEqual([
      { id: offer.id, state: "answer", text: "Maya is building payroll for dental clinics. Text Moka yes or no." },
    ]);
    expect((await accountView(store, maya)).intros).toEqual([]);

    await store.updateMatch(offer.id, { status: "a_yes" });
    expect((await accountView(store, me)).intros[0]).toMatchObject({ state: "waiting", text: "Waiting to hear back from Maya." });
    expect((await accountView(store, maya)).intros[0]).toMatchObject({
      state: "answer",
      text: "Jay is an infra engineer, and would like to grab coffee. Text Moka yes or no.",
    });

    await store.updateMatch(offer.id, { status: "grouped" });
    expect((await accountView(store, me)).intros).toEqual([
      { id: offer.id, state: "grouped", text: "You're in a group chat with Maya. Text 'spin' there for another spot." },
    ]);
  });
});
