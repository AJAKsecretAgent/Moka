import { afterEach, describe, expect, it, vi } from "vitest";

// No network: places resolve from a fixed table, as Nominatim would resolve these city names.
vi.mock("./geo", () => ({
  geocode: vi.fn(async (_store: unknown, place: string) => {
    const cities = ["San Francisco", "Palo Alto", "Oakland", "New York", "Brooklyn", "Seattle", "Austin", "Boston", "Los Angeles", "London", "Berlin", "Bengaluru", "Toronto", "Singapore"];
    const city = cities.find((name) => name.toLowerCase() === place.toLowerCase().trim());
    return city ? { lat: 1, lng: 1, city } : null;
  }),
}));
vi.mock("./spots", () => ({ pollOptions: vi.fn(async () => ["A", "B", "C"]), spin: vi.fn(async () => "A") }));

import { handleTurn } from "./brain";
import { MemoryStore } from "./db";
import { LOCAL_WINDOW_MS, localMemberCount, localMembers } from "./localMembers";

for (const key of ["OPENAI_API_KEY", "LINQ_API_KEY", "LUXOR_AUTH_TOKEN", "SUPABASE_URL"]) delete process.env[key];

afterEach(() => vi.unstubAllEnvs());

describe("local members", () => {
  it("are off unless asked for, and always off in production and on Vercel", () => {
    expect(localMemberCount({ NODE_ENV: "development" })).toBe(0);
    expect(localMemberCount({ NODE_ENV: "development", MOKA_LOCAL_MEMBERS: "556" })).toBe(556);
    expect(localMemberCount({ NODE_ENV: "production", MOKA_LOCAL_MEMBERS: "556" })).toBe(0);
    expect(localMemberCount({ NODE_ENV: "development", VERCEL: "1", MOKA_LOCAL_MEMBERS: "556" })).toBe(0);
    expect(localMemberCount({ NODE_ENV: "development", VERCEL_ENV: "preview", MOKA_LOCAL_MEMBERS: "556" })).toBe(0);
    expect(localMemberCount({ NODE_ENV: "development", MOKA_LOCAL_MEMBERS: "lots" })).toBe(0);
  });

  it("builds the same 556 varied people every run, none with a phone number", () => {
    const now = new Date("2026-12-19T12:00:00Z");
    const members = localMembers(556, now);
    expect(members).toHaveLength(556);
    expect(localMembers(556, now)).toEqual(members);
    expect(new Set(members.map((member) => member.sender_key)).size).toBe(556);
    expect(members.every((member) => /^local:member-\d{3}$/.test(member.sender_key))).toBe(true);
    expect(new Set(members.map((member) => member.pitch)).size).toBeGreaterThan(200);
    expect(new Set(members.map((member) => member.city)).size).toBe(14);
    const engineers = members.filter((member) => member.kind === "engineer").length;
    expect(engineers).toBeGreaterThan(150);
    expect(engineers).toBeLessThan(300);
    expect(members.every((member) => member.embedding.length === 1536 && new Date(member.created_at) <= now)).toBe(true);
  });

  it("gives every member a chat that the real brain turns into exactly that profile", async () => {
    const members = localMembers(556);
    const store = new MemoryStore();
    for (const member of members) {
      const theirs = member.chat.filter((line) => line.direction === "in");
      const mokas = member.chat.filter((line) => line.direction === "out");
      expect(theirs).toHaveLength(5);
      let user = null;
      for (const [step, line] of theirs.entries()) {
        const result = await handleTurn(store, { channel: "imessage", senderKey: member.sender_key, text: line.body });
        user = result.user;
        // Moka says what the stored chat says it said. The last reply depends on who else has joined by then.
        if (step < 4) expect(result.replies, `${member.sender_key}: "${line.body}"`).toEqual([mokas[step].body]);
        else expect(result.replies[0]).toContain("You're in.");
      }
      expect(user, member.sender_key).toMatchObject({
        onboarding_step: "ready",
        display_name: member.display_name,
        kind: member.kind,
        purposes: member.purposes,
        pitch: member.pitch,
        city: member.city,
      });
      expect(user!.personality?.answers).toEqual(member.personality.answers);
      expect(user!.personality?.archetype).toBe(member.personality.archetype);
    }
  }, 120_000); // 2,780 turns, each later person ranked against everyone before them

  it("words the chats differently from person to person", () => {
    const members = localMembers(556);
    const said = (step: number) => new Set(members.map((member) => member.chat[step * 2].body));
    expect(said(0).size).toBeGreaterThanOrEqual(5); // START, hey, hi ...
    expect(said(1).size).toBeGreaterThan(150); // role lines, with and without a name
    expect(said(2).size).toBeGreaterThan(60); // the same five answers written six ways
    expect(said(3).size).toBeGreaterThan(50);
    const named = members.filter((member) => member.display_name).length;
    expect(named).toBeGreaterThan(330);
    expect(named).toBeLessThan(450);
    expect(JSON.stringify(members.map((member) => member.chat))).not.toMatch(/https?:|\+\d{6,}|@/);
  });

  it("spreads the 556 sign-ups over the two hours before now", () => {
    const now = new Date("2026-12-19T12:00:00Z");
    const members = localMembers(556, now);
    const start = now.getTime() - LOCAL_WINDOW_MS;
    const times = members.flatMap((member) => member.chat.map((line) => new Date(line.at).getTime()));
    expect(Math.min(...times)).toBeGreaterThanOrEqual(start);
    expect(Math.max(...times)).toBeLessThanOrEqual(now.getTime());
    // every 15-minute slice of the window has people signing up in it, none has a pile-up
    const slices = Array.from({ length: 8 }, () => 0);
    for (const member of members) slices[Math.floor(((new Date(member.created_at).getTime() - start) / LOCAL_WINDOW_MS) * 8)] += 1;
    expect(Math.min(...slices)).toBeGreaterThan(35);
    expect(Math.max(...slices)).toBeLessThan(110);
    for (const member of members) {
      const at = member.chat.map((line) => new Date(line.at).getTime());
      expect([...at].sort((a, b) => a - b)).toEqual(at); // in order
      expect(at[1] - at[0]).toBeLessThan(4000); // Moka answers within seconds
      expect(at[2] - at[1]).toBeGreaterThanOrEqual(8000); // people take longer
      expect(member.created_at).toBe(member.chat[0].at);
      expect(member.ready_at).toBe(member.chat[9].at);
    }
  });

  it("join the in-memory store as ordinary members a texter can be matched with", async () => {
    vi.stubEnv("MOKA_LOCAL_MEMBERS", "556");
    const store = new MemoryStore();
    const points = await store.mapPoints();
    // Local members who are founders or engineers are pins; the made-up demo pool never is (it has no prospect row).
    const local = (await Promise.all(points.map((point) => store.getUser(point.id)))).filter(Boolean);
    expect(local.every((user) => !user!.is_demo && user!.sender_key.startsWith("local:"))).toBe(true);
    expect(points.length).toBeGreaterThan(300);
    expect(points.length).toBeLessThanOrEqual(556);

    const me = await store.createUser({ channel: "imessage", sender_key: "+14155550142", lat: 37.77, lng: -122.42, onboarding_step: "ready", opted_in_at: new Date().toISOString() });
    const nearby = await store.findCandidates(me, { demo: false, maxKm: 48, limit: 20 });
    expect(nearby).toHaveLength(20);
    expect(nearby.every((user) => !user.is_demo && user.sender_key.startsWith("local:"))).toBe(true);

    // The chats are in the turns log in clock order, and new turns continue after them.
    const turns = await store.recentTurns(10_000);
    expect(turns).toHaveLength(5560);
    expect(turns.every((turn, i) => i === 0 || turn.created_at <= turns[i - 1].created_at)).toBe(true);
    const span = new Date(turns[0].created_at).getTime() - new Date(turns[turns.length - 1].created_at).getTime();
    expect(span).toBeGreaterThan(LOCAL_WINDOW_MS * 0.9);
    expect(span).toBeLessThanOrEqual(LOCAL_WINDOW_MS);
    const added = await store.insertTurn({ user_id: me.id, channel: "imessage", direction: "in", body: "hi", linq_chat_id: null, linq_message_id: null });
    expect(added?.id).toBe(5561);
  });

  it("stay out of the store by default and in production", async () => {
    expect(await new MemoryStore().mapPoints()).toHaveLength(0);
    vi.stubEnv("MOKA_LOCAL_MEMBERS", "556");
    vi.stubEnv("NODE_ENV", "production");
    expect(await new MemoryStore().mapPoints()).toHaveLength(0);
  });
});
