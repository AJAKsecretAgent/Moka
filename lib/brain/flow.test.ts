import { beforeEach, describe, expect, it, vi } from "vitest";

// No network: geocoding and spots are mocked, and no keys are set.
vi.mock("../geo", () => ({
  geocode: vi.fn(async (_store: unknown, place: string) => {
    const places: Record<string, { lat: number; lng: number; city: string }> = {
      "palo alto": { lat: 37.4419, lng: -122.143, city: "Palo Alto" },
      "menlo park": { lat: 37.4529, lng: -122.1817, city: "Menlo Park" },
      berlin: { lat: 52.52, lng: 13.405, city: "Berlin" },
    };
    return places[place.toLowerCase().trim()] ?? null;
  }),
}));
vi.mock("../spots", () => ({
  pollOptions: vi.fn(async () => ["Coupa Cafe (cafe, 0.3 km)", "Philz (cafe, 0.6 km)", "Heritage Park (park, 0.9 km)"]),
  spin: vi.fn(async () => "Verve (cafe, 0.4 km)"),
}));

import { MemoryStore } from "../db";
import { executeActions, sendReplies } from "./execute";
import { anchorDemos, handleTurn } from "./index";
import { MAX_KM } from "../matcher";
import { T } from "./templates";

for (const key of ["OPENAI_API_KEY", "LINQ_API_KEY", "LUXOR_AUTH_TOKEN", "SUPABASE_URL"]) delete process.env[key];

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
});

async function webTurn(text: string, session = "s1") {
  const result = await handleTurn(store, { channel: "web", senderKey: `web:${session}`, text }, { enrichGate: async () => true });
  const ctx = { store, user: result.user! };
  await sendReplies(ctx, result.replies);
  const simulated = await executeActions(ctx, result.actions);
  return { ...result, simulated };
}

describe("browser tester flow", () => {
  it("goes from START to a simulated group chat with a poll", async () => {
    const start = await webTurn("START");
    expect(start.replies).toEqual([T.welcome]);
    expect(start.isNew).toBe(true);

    const kind = await webTurn("I'm Jay, an engineer looking to get hired");
    expect(kind.replies).toEqual([T.vibeCheck]);
    expect(kind.user?.kind).toBe("engineer");
    expect(kind.user?.purposes).toContain("hiring");
    expect(kind.user?.display_name).toBe("Jay");

    const vibe = await webTurn("1b 2a 3a 4b 5b");
    expect(vibe.replies).toEqual([T.vibeDone("night-owl Craftsperson")]);
    expect(vibe.replies[0]).toMatch(/^You're a night-owl Craftsperson\. Last bit: send me your startup's site/);
    expect(vibe.user?.onboarding_step).toBe("asked_pitch");
    expect(vibe.user?.personality?.answers).toEqual({ depth: "b", decide: "a", energy: "a", hours: "b", role: "b" });
    expect(vibe.user?.personality?.summary).toBe("jumps across ideas, decides with data, prefers 1:1s, a night owl, hands-on builder");

    // A site is given but Luxor is not configured, so the job fails to start and Moka asks for a pitch.
    const site = await webTurn("jaybuilds.dev, Palo Alto");
    expect(site.replies).toEqual([T.reading]);
    expect(site.simulated[0]?.type).toBe("enrich_failed");
    const afterFail = await store.getUserBySender("web:s1");
    expect(afterFail?.onboarding_step).toBe("asked_oneliner");
    expect(afterFail?.url).toBe("https://jaybuilds.dev");
    expect(afterFail?.lat).toBeCloseTo(37.4419);

    const pitch = await webTurn("rust and infra, mostly schedulers for gpu clusters");
    expect(pitch.user?.onboarding_step).toBe("ready");
    expect(pitch.user?.opted_in_at).toBeTruthy();
    expect(pitch.user?.embedding).toHaveLength(1536);
    expect(pitch.replies[0]).toMatch(/^Got it, you work on rust and infra/);

    const ask = await webTurn("coffee with a founder near me this week");
    expect(ask.replies).toHaveLength(1);
    expect(ask.replies[0]).toMatch(/ is .+Want an intro\? \(yes\/no\)$/);
    const [match] = await store.openMatchesFor(pitch.user!.id);
    expect(match.status).toBe("proposed");
    const them = await store.getUser(match.user_b);
    expect(them?.is_demo).toBe(true);
    expect(them?.kind).toBe("founder");

    const yes = await webTurn("yes");
    expect(yes.replies).toEqual([T.demoSaidYes]);
    const group = yes.simulated.find((event) => event.type === "group_created");
    expect(group).toBeDefined();
    if (group?.type !== "group_created") throw new Error("no group");
    expect(group.members).toEqual(["you", them!.display_name]);
    expect(group.poll).toHaveLength(3);
    expect(group.opener).toContain("Jay");
    expect(group.opener).not.toMatch(/\{me\}|\{them\}/);
    expect((await store.getMatch(match.id))?.status).toBe("grouped");

    const spin = await webTurn("spin");
    expect(spin.replies).toEqual([T.spin("Verve (cafe, 0.4 km)")]);

    // The async messages the tester fetches are stored as outbound turns.
    const outbound = await store.outboundAfter(pitch.user!.id, 0);
    expect(outbound.some((turn) => turn.body.startsWith("[poll]"))).toBe(true);
  });

  it("re-anchors demo profiles around a tester far from them", async () => {
    await webTurn("START", "far");
    await webTurn("founder, coffee", "far");
    await webTurn("aabaa", "far");
    await webTurn("Berlin", "far");
    await webTurn("a tool that turns invoices into ledgers", "far");
    const ask = await webTurn("coffee with someone near me", "far");
    expect(ask.replies[0]).toMatch(/Want an intro/);
    const me = (await store.getUserBySender("web:far"))!;
    const anchored = anchorDemos(me, await store.findCandidates(me, { demo: true, maxKm: MAX_KM, limit: 20 }));
    expect(anchored.every((demo) => Math.abs(demo.lat! - 52.52) < 1)).toBe(true);
  });

  it("re-asks the place when it cannot be found", async () => {
    await webTurn("START", "p");
    await webTurn("engineer", "p");
    await webTurn("skip", "p");
    const place = await webTurn("Atlantis", "p");
    expect(place.replies[0]).toMatch(/couldn't find/);
  });

  it("asks the vibe check once more, then moves on without a profile", async () => {
    await webTurn("START", "v");
    await webTurn("engineer, coffee", "v");
    const first = await webTurn("hmm not sure", "v");
    expect(first.replies).toEqual([T.vibeRetry]);
    expect(first.user?.onboarding_step).toBe("asked_vibe_again");
    const second = await webTurn("still not sure", "v");
    expect(second.replies).toEqual([T.vibeDone(null)]);
    expect(second.user?.onboarding_step).toBe("asked_pitch");
    expect(second.user?.personality?.skipped).toBe(true);
  });

  it("ignores a duplicate Linq message id", async () => {
    const input = { channel: "imessage" as const, senderKey: "+14155550100", text: "START", chatId: "c1", messageId: "m1" };
    const first = await handleTurn(store, input);
    const second = await handleTurn(store, input);
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.replies).toEqual([]);
  });
});

describe("iMessage flow between two real users", () => {
  async function onboard(phone: string, kindText: string, place: string, pitch: string) {
    const turn = (text: string) => handleTurn(store, { channel: "imessage", senderKey: phone, text, chatId: `chat-${phone}` });
    await turn("START");
    await turn(kindText);
    await turn("abaab");
    await turn(place);
    return (await turn(pitch)).user!;
  }

  it("proposes, mirrors to B, and creates the group when B says yes", async () => {
    const a = await onboard("+14155550101", "engineer, hiring", "Palo Alto", "rust infra for gpu clusters");
    const b = await onboard("+14155550102", "founder, hiring", "Menlo Park", "a rust control plane for gpu clusters");
    expect(a.onboarding_step).toBe("ready");
    expect(b.onboarding_step).toBe("ready");

    const ask = await handleTurn(store, { channel: "imessage", senderKey: a.sender_key, text: "coffee with a founder this week" });
    expect(ask.replies[0]).toMatch(/Want an intro/);
    const [match] = await store.openMatchesFor(a.id);
    expect(match.user_b).toBe(b.id); // real users never match demo profiles

    const aYes = await handleTurn(store, { channel: "imessage", senderKey: a.sender_key, text: "yes" });
    expect(aYes.replies).toEqual([T.askedThem]);
    expect(aYes.actions[0]).toMatchObject({ type: "propose_to_other", toUserId: b.id });
    expect((await store.getMatch(match.id))?.status).toBe("a_yes");

    const bYes = await handleTurn(store, { channel: "imessage", senderKey: b.sender_key, text: "yeah" });
    expect(bYes.actions.map((action) => action.type)).toEqual(["notify", "create_group"]);
    expect((await store.getMatch(match.id))?.status).toBe("b_yes");
  });

  it("tells A when B declines", async () => {
    const a = await onboard("+14155550103", "founder, coffee", "Palo Alto", "payroll for dental clinics");
    const b = await onboard("+14155550104", "engineer, coffee", "Palo Alto", "ios apps with on-device speech");
    await handleTurn(store, { channel: "imessage", senderKey: a.sender_key, text: "coffee with an engineer" });
    await handleTurn(store, { channel: "imessage", senderKey: a.sender_key, text: "yes" });
    const no = await handleTurn(store, { channel: "imessage", senderKey: b.sender_key, text: "no thanks" });
    expect(no.actions).toEqual([{ type: "notify", toUserId: a.id, text: T.theyDeclined }]);
  });
});

describe("vibe check retake", () => {
  it("lets someone already onboarded take the test and go straight back to ready", async () => {
    const turn = (text: string) => handleTurn(store, { channel: "imessage", senderKey: "+14155550199", text, chatId: "chat-r" });
    await turn("START");
    await turn("engineer, coffee");
    await turn("skip");
    await turn("Palo Alto");
    const ready = (await turn("ios apps with on-device speech")).user!;
    expect(ready.onboarding_step).toBe("ready");
    expect(ready.personality?.skipped).toBe(true);

    const card = await turn("my card");
    expect(card.replies[0]).toMatch(/\/card\/[0-9a-f-]{36}\.[0-9a-f]{20}$/);

    const ask = await turn("vibe check");
    expect(ask.replies).toEqual([T.vibeCheckAgain]);
    const saved = await turn("bbbbb");
    expect(saved.replies).toEqual([T.vibeSaved("night-owl Ringleader")]);
    expect(saved.user?.onboarding_step).toBe("ready");
    expect(saved.user?.pitch).toBe(ready.pitch);
    expect(saved.user?.personality?.archetype).toBe("night-owl Ringleader");
  });
});
