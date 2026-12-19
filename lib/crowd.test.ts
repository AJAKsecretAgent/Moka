import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./geo", () => ({
  geocode: vi.fn(async (_store: unknown, place: string) =>
    /atlantis/i.test(place) ? null : { lat: 51.5072, lng: -0.1276, city: place.split(",")[0].trim() },
  ),
}));
vi.mock("./spots", () => ({ pollOptions: vi.fn(async () => ["A", "B", "C"]), spin: vi.fn(async () => "A") }));

import { chatWithMoka, demoProfile, personaFor, pickPersonas, type YcCompany } from "./crowd";
import { MemoryStore } from "./db";
import { T } from "./brain/templates";

for (const key of ["OPENAI_API_KEY", "LINQ_API_KEY", "LUXOR_AUTH_TOKEN", "SUPABASE_URL"]) delete process.env[key];

const company = (over: Partial<YcCompany> = {}): YcCompany => ({
  name: "Gridworks",
  slug: "gridworks",
  one_liner: "On-demand electronics manufacturing for hardware teams",
  industry: "Industrials",
  tags: ["Hardware", "Robotics"],
  all_locations: "London, England, United Kingdom; Remote",
  isHiring: true,
  status: "Active",
  stage: "Early",
  ...over,
});

let scratch: MemoryStore;
beforeEach(() => {
  scratch = new MemoryStore();
});

describe("personaFor", () => {
  it("is the same every time and carries no company name or link", () => {
    const persona = personaFor(company())!;
    expect(personaFor(company())).toEqual(persona);
    expect(persona.senderKey).toBe("demo:yc:gridworks");
    expect(persona.place).toBe("London, England, United Kingdom");
    expect(persona.vibe).toMatch(/^[ab]{5}$/);
    expect(JSON.stringify({ ...persona, senderKey: "" })).not.toMatch(/gridworks|https?:/i);
  });

  it("skips thin, inactive, remote-only and self-naming listings", () => {
    expect(personaFor(company({ one_liner: "AI" }))).toBeNull();
    expect(personaFor(company({ status: "Inactive" }))).toBeNull();
    expect(personaFor(company({ all_locations: "Remote" }))).toBeNull();
    expect(personaFor(company({ all_locations: "" }))).toBeNull();
    expect(personaFor(company({ slug: undefined }))).toBeNull();
    expect(personaFor(company({ one_liner: "Gridworks builds factories for hardware teams" }))).toBeNull();
    expect(personaFor(company({ one_liner: "Sign up at gridworks.com for fast boards" }))).toBeNull();
    expect(personaFor(company({ one_liner: "We build boards. Fast and cheap for teams" }))).toBeNull();
  });

  it("mixes founders and engineers and never repeats a listing", () => {
    const many = Array.from({ length: 300 }, (_, i) => company({ slug: `co-${i}`, name: `Co${i}x`, isHiring: i % 2 === 0 }));
    const personas = pickPersonas([...many, ...many.slice(0, 10)]);
    expect(personas).toHaveLength(300);
    const engineers = personas.filter((persona) => persona.kind === "engineer").length;
    expect(engineers).toBeGreaterThan(60);
    expect(engineers).toBeLessThan(140);
    expect(pickPersonas(many).map((persona) => persona.senderKey)).toEqual(personas.map((persona) => persona.senderKey));
  });
});

describe("chatWithMoka", () => {
  it("walks the real onboarding and ends with a ready profile", async () => {
    for (const slug of ["gridworks", "alpha", "bravo", "charlie", "delta", "echo"]) {
      const persona = personaFor(company({ slug, isHiring: slug.length % 2 === 0 }))!;
      const chat = await chatWithMoka(scratch, persona);
      if (!chat.ok) throw new Error(`${slug}: ${chat.reason}`);
      expect(chat.transcript[1]).toEqual({ from: "moka", text: T.welcome });
      expect(chat.transcript.filter((line) => line.from === "them")).toHaveLength(5);
      expect(chat.user.kind).toBe(persona.kind);
      expect(chat.user.purposes).toEqual(expect.arrayContaining(persona.purposes));
      expect(chat.user.pitch).toBe(persona.pitch);
      expect(chat.user.city).toBe("London");
      expect(chat.user.display_name).toBeNull();
      expect(chat.user.personality?.skipped).toBeFalsy();
      expect(chat.user.embedding).toHaveLength(1536);
    }
  });

  it("stops instead of saving half a profile when the place is unknown", async () => {
    const chat = await chatWithMoka(scratch, personaFor(company({ all_locations: "Atlantis" }))!);
    expect(chat).toMatchObject({ ok: false, reason: "place not found: Atlantis" });
  });
});

describe("demoProfile", () => {
  it("is marked demo, nameless and linkless, and is never offered to a real texter", async () => {
    const persona = personaFor(company())!;
    const chat = await chatWithMoka(scratch, persona);
    if (!chat.ok) throw new Error(chat.reason);
    const profile = await demoProfile(chat.user, persona);
    expect(profile).toMatchObject({ is_demo: true, display_name: null, url: null, onboarding_step: "ready", sender_key: "demo:yc:gridworks" });
    expect(profile.enriched?.founders).toEqual([]);

    const live = new MemoryStore();
    await live.createUser(profile);
    const texter = await live.createUser({ channel: "imessage", sender_key: "+14155550142", lat: 51.5, lng: -0.12, onboarding_step: "ready", opted_in_at: new Date().toISOString() });
    const forTexter = await live.findCandidates(texter, { demo: false, maxKm: 50, limit: 50 });
    expect(forTexter).toEqual([]);
    const forTester = await live.findCandidates(texter, { demo: true, maxKm: 50, limit: 50 });
    expect(forTester.some((user) => user.sender_key === "demo:yc:gridworks")).toBe(true);
  });
});
