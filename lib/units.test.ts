import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "./db";
import { findUrl, parseSiteAndPlace } from "./brain/intents";
import { classify } from "./brain/intents";
import { parseInbound, verifyWebhook } from "./linq";
import { checkTurnLimits, LIMITS, takeEnrichSlot } from "./rateLimit";
import { redact, redactPhone } from "./redact";
import { domainRules } from "./luxor";
import { pickSpots } from "./spots";
import { T } from "./brain/templates";
import { pitchPhrase, rankMatches } from "./matcher";
import { FIXTURES } from "./matcher/fixtures";
import { buildPersonality, clickPoints, compatibility, parseLetters, personalityFromLetters, vibeCheckMessage } from "./personality";

delete process.env.OPENAI_API_KEY;

describe("redact", () => {
  it("masks phones, emails, names and personal links", () => {
    expect(redactPhone("+14155550142")).toBe("+1••••••••42");
    const out = redact("Priya Shah at priya@acme.com, +1 415 555 0142, https://linkedin.com/in/priya and https://acme.com/careers", ["Priya Shah"]);
    expect(out).not.toMatch(/Priya|priya@|0142|linkedin/);
    expect(out).toContain("P.");
    expect(out).toContain("•••@acme.com");
    expect(out).toContain("acme.com");
  });
});

describe("webhook", () => {
  const secret = `whsec_${Buffer.from("test-secret-key").toString("base64")}`;
  const body = JSON.stringify({ event_type: "message.received", data: {} });
  const sign = (id: string, ts: string) =>
    createHmac("sha256", Buffer.from("test-secret-key")).update(`${id}.${ts}.${body}`).digest("base64");

  it("accepts a valid signature and rejects bad, old or unsigned ones", () => {
    const now = 1_800_000_000;
    const headers = (sig: string, ts = String(now)) =>
      new Headers({ "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": sig });
    expect(verifyWebhook(body, headers(`v1,${sign("msg_1", String(now))}`), secret, now)).toBe(true);
    expect(verifyWebhook(body, headers(`v1,bad v1,${sign("msg_1", String(now))}`), secret, now)).toBe(true);
    expect(verifyWebhook(body, headers("v1,AAAA"), secret, now)).toBe(false);
    expect(verifyWebhook(body, headers(`v1,${sign("msg_1", String(now - 600))}`, String(now - 600)), secret, now)).toBe(false);
    expect(verifyWebhook(body, headers(`v1,${sign("msg_1", String(now))}`), undefined, now)).toBe(false);
  });

  it("parses both webhook versions", () => {
    const v2026 = parseInbound({
      event_type: "message.received",
      data: {
        id: "m1",
        direction: "inbound",
        chat: { id: "c1", is_group: false },
        sender_handle: { handle: "+14155550100", is_me: false },
        parts: [{ type: "text", value: "START" }],
      },
    });
    expect(v2026).toMatchObject({ messageId: "m1", chatId: "c1", sender: "+14155550100", text: "START", fromMe: false, isGroup: false });
    const v2025 = parseInbound({
      event_type: "message.received",
      data: { chat_id: "c2", from: "+14155550101", is_from_me: true, is_group: true, message: { id: "m2", parts: [{ type: "text", value: "hi" }] } },
    });
    expect(v2025).toMatchObject({ messageId: "m2", chatId: "c2", fromMe: true, isGroup: true, text: "hi" });
    expect(parseInbound({ event_type: "message.delivered", data: {} })).toBeNull();
  });
});

describe("rate limits", () => {
  it("blocks past 30 turns per session per hour", async () => {
    const store = new MemoryStore();
    for (let i = 0; i < LIMITS.turnsPerSessionPerHour; i++) expect((await checkTurnLimits(store, "s", "ip")).ok).toBe(true);
    expect((await checkTurnLimits(store, "s", "ip")).ok).toBe(false);
  });

  it("allows one Luxor job per session", async () => {
    const store = new MemoryStore();
    expect(await takeEnrichSlot(store, "s", "ip")).toBe(true);
    expect(await takeEnrichSlot(store, "s", "ip")).toBe(false);
  });
});

describe("parsing", () => {
  it("finds sites and places", async () => {
    expect(findUrl("acme.dev, Palo Alto")).toBe("https://acme.dev");
    expect(findUrl("email me at jay@acme.com")).toBeNull();
    expect(await parseSiteAndPlace("https://acme.com and I'm in Palo Alto")).toEqual({ url: "https://acme.com", place: "Palo Alto" });
    expect(await parseSiteAndPlace("no site yet, Mission, San Francisco")).toEqual({ url: null, place: "Mission, San Francisco" });
    expect(await parseSiteAndPlace("no site yet, Palo Alto")).toEqual({ url: null, place: "Palo Alto" });
    expect(await parseSiteAndPlace("stealth, based in Menlo Park")).toEqual({ url: null, place: "Menlo Park" });
  });

  it("classifies the core intents without a model", async () => {
    expect((await classify("coffee with a founder near me this week")).intent).toBe("find_match");
    expect(await classify("coffee with a founder near me this week")).toMatchObject({ wantKind: "founder", purpose: "coffee" });
    expect(await classify("looking for a cofounder")).toMatchObject({ intent: "find_match", purpose: "cofounder", wantKind: null });
    expect((await classify("yes!")).intent).toBe("answer_yes");
    expect((await classify("nah")).intent).toBe("answer_no");
    expect((await classify("spin")).intent).toBe("spin");
  });
});

describe("luxor and spots helpers", () => {
  it("allows the apex and subdomains of a site", () => {
    expect(domainRules("https://www.acme.com/about")).toEqual(["www.acme.com", "acme.com", "**.acme.com"]);
  });

  it("picks distinct spots", () => {
    const spots = ["a", "b", "c", "d"].map((name, i) => ({ osm_id: String(i), name, kind: "cafe" as const, lat: 0, lng: 0 }));
    const picked = pickSpots(spots, 3);
    expect(new Set(picked.map((spot) => spot.name)).size).toBe(3);
  });
});

describe("message wording", () => {
  it("turns a first-person pitch into a phrase", () => {
    expect(pitchPhrase("I build Rust infra for GPU clusters.")).toBe("Rust infra for GPU clusters");
    expect(pitchPhrase("We're building payroll for dental clinics")).toBe("payroll for dental clinics");
    expect(T.ready("engineer", "I build Rust infra")).toContain("you work on Rust infra.");
  });

  it("never greets an unnamed person as 'you' next to a name", () => {
    const opener = "Hi {me} and {them}, you could compare GPU schedulers.";
    expect(T.groupOpener(opener, null, "Maya")).toMatch(/^Hi you two, /);
    expect(T.groupOpener(opener, "Sam", "Maya")).toMatch(/^Hi Sam and Maya, /);
    expect(T.groupOpener("{me}, meet {them}: both on infra.", null, "Maya")).toMatch(/^Hey, meet Maya/);
  });
});

describe("vibe check", () => {
  it("reads five a/b answers written several ways", () => {
    expect(parseLetters("abbab")).toEqual(["a", "b", "b", "a", "b"]);
    expect(parseLetters("A, B, B, A, B")).toEqual(["a", "b", "b", "a", "b"]);
    expect(parseLetters("1a 2b 3) b 4. a 5:b")).toEqual(["a", "b", "b", "a", "b"]);
    expect(parseLetters("abba")).toBeNull();
    expect(parseLetters("a lot of things")).toBeNull();
  });

  it("fits in one message with no URL", () => {
    const text = vibeCheckMessage("Nice.");
    expect(text).not.toMatch(/https?:/);
    expect(text.split("\n")).toHaveLength(6);
  });

  it("builds an archetype only when role and energy are known", () => {
    expect(personalityFromLetters("aaaaa").archetype).toBe("early-bird Strategist");
    expect(personalityFromLetters("bbbbb").archetype).toBe("night-owl Ringleader");
    expect(buildPersonality({ depth: "a", decide: null, energy: null, hours: "b", role: "a" }).archetype).toBeNull();
  });

  it("scores shared rhythm for coffee and opposite roles for cofounders", () => {
    const planner = personalityFromLetters("aaaaa");
    const twin = personalityFromLetters("aaaaa");
    const builder = personalityFromLetters("abaab");
    const opposite = personalityFromLetters("bbbbb");
    expect(compatibility(planner, twin, "coffee")).toBe(1);
    expect(compatibility(planner, opposite, "coffee")).toBe(0);
    expect(compatibility(planner, null, "coffee")).toBe(0.5);
    // Same rhythm, different role and decision style: the better cofounder pair.
    expect(compatibility(planner, builder, "cofounder")).toBeGreaterThan(compatibility(planner, twin, "cofounder"));
  });

  it("lists only traits two people really share", () => {
    const a = personalityFromLetters("abbab");
    expect(clickPoints(a, personalityFromLetters("abbaa"), "coffee")).toEqual(["both early birds", "both love a big room", "both like going deep on one problem"]);
    expect(clickPoints(a, personalityFromLetters("babba"), "cofounder")[0]).toBe("one is big-picture and the other a hands-on builder");
    expect(clickPoints(a, null, "coffee")).toEqual([]);
  });

  it("lets personality break a tie between two equally good candidates", async () => {
    const base = FIXTURES[0];
    const me = { ...base, id: "me", personality: personalityFromLetters("aaaaa") };
    const alike = { ...base, id: "alike", personality: personalityFromLetters("aaaaa") };
    const unlike = { ...base, id: "unlike", personality: personalityFromLetters("bbbbb") };
    const ranked = await rankMatches(me, [unlike, alike], "coffee");
    expect(ranked.map((match) => match.candidateId)).toEqual(["alike", "unlike"]);
  });
});

describe("personality card", () => {
  const id = "6164497a-492b-4296-9cf6-754b8a90078e";
  it("accepts its own token and rejects forged or edited ones", async () => {
    const { cardToken, userIdFromCardToken } = await import("./card");
    const token = cardToken(id);
    expect(userIdFromCardToken(token)).toBe(id);
    expect(userIdFromCardToken(`${id}.0000000000aaaaaaaaaa`)).toBeNull();
    expect(userIdFromCardToken(token.replace("6164", "6165"))).toBeNull();
    expect(userIdFromCardToken("not-a-token")).toBeNull();
  });

  it("never shows a phone number or email", async () => {
    const { cardView } = await import("./card");
    const store = new MemoryStore();
    const user = await store.createUser({ channel: "imessage", sender_key: "+14155550142", display_name: "Sam Lee", kind: "engineer", purposes: ["coffee"], pitch: "ios apps", personality: personalityFromLetters("abbab") });
    const view = JSON.stringify(cardView(user));
    expect(view).not.toContain("4155550142");
    expect(view).toContain("Sam");
    expect(view).not.toContain("Lee");
    expect(view).toContain("Ringleader");
  });
});
