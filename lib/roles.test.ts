import { beforeEach, describe, expect, it, vi } from "vitest";

// No network: geocoding is mocked, and no keys are set.
vi.mock("./geo", () => ({
  geocode: vi.fn(async (_store: unknown, place: string) => {
    const places: Record<string, { lat: number; lng: number; city: string }> = {
      "palo alto": { lat: 37.4419, lng: -122.143, city: "Palo Alto" },
      "menlo park": { lat: 37.4529, lng: -122.1817, city: "Menlo Park" },
    };
    return places[place.toLowerCase().trim()] ?? null;
  }),
}));

import { profileGaps } from "./account";
import { handleTurn } from "./brain/index";
import { T } from "./brain/templates";
import { cardView } from "./card";
import { MemoryStore } from "./db";
import { purposeFit, type Person } from "./matcher";
import { parseRole, roleNoun } from "./roles";

for (const key of ["OPENAI_API_KEY", "LINQ_API_KEY", "LUXOR_AUTH_TOKEN", "SUPABASE_URL", "MOKA_LOCAL_MEMBERS"]) delete process.env[key];

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
});

const text = (body: string, phone = "+15550001111") => handleTurn(store, { channel: "imessage", senderKey: phone, text: body });

async function join(phone: string, lines: string[]) {
  let last = await text("START", phone);
  for (const line of lines) last = await text(line, phone);
  return last;
}

describe("parseRole", () => {
  it("keeps founder and engineer as the two matcher buckets", () => {
    expect(parseRole("I'm an engineer looking to get hired")).toEqual({ kind: "engineer", role: null });
    expect(parseRole("Founder, looking for a designer")).toEqual({ kind: "founder", role: null });
  });

  it("takes any other role", () => {
    expect(parseRole("designer")).toEqual({ kind: null, role: "designer" });
    expect(parseRole("I do UX, here for coffee")).toEqual({ kind: null, role: "designer" });
    expect(parseRole("builder")).toEqual({ kind: null, role: "builder" });
    expect(parseRole("I'm a product manager looking for a cofounder")).toEqual({ kind: null, role: "product manager" });
    expect(parseRole("I'm a barista and I want coffee chats")).toEqual({ kind: null, role: "barista" });
    expect(parseRole("Nurse, coffee")).toEqual({ kind: null, role: "nurse" });
  });

  it("does not read a greeting or a command as a job", () => {
    for (const word of ["hi", "hello", "what?", "login", "coffee", "ok"]) expect(parseRole(word)).toBeNull();
    expect(parseRole("hello there", { bare: false })).toBeNull();
  });

  it("names the role with the right article", () => {
    expect(roleNoun({ kind: null, enriched: { role: "designer" } })).toBe("a designer");
    expect(roleNoun({ kind: "engineer", enriched: null })).toBe("an engineer");
    expect(roleNoun({ kind: null, enriched: null })).toBe("someone");
  });
});

describe("onboarding with any role", () => {
  it("lets a designer in, with no site", async () => {
    const start = await text("START");
    expect(start.replies).toEqual([T.welcome]);
    const role = await text("I'm Tianci, a designer, here for coffee");
    expect(role.replies).toEqual([T.vibeCheck]);
    expect(role.user).toMatchObject({ kind: null, display_name: "Tianci", purposes: ["coffee"], enriched: { role: "designer" } });
    await text("abbab");
    const place = await text("Palo Alto");
    expect(place.replies).toEqual([T.askOneLiner]);
    const done = await text("a design system for hardware dashboards");
    expect(done.user).toMatchObject({ onboarding_step: "ready", url: null, city: "Palo Alto" });
    expect(done.replies[0]).toContain("you work on a design system for hardware dashboards");
    expect(cardView(done.user!).kind).toBe("Designer");
  });

  it("asks again only when the answer says nothing, then takes a bare purpose", async () => {
    await text("START");
    expect((await text("hi")).replies).toEqual([T.askKindAgain]);
    const next = await text("just coffee");
    expect(next.replies).toEqual([T.vibeCheck]);
    expect(next.user?.enriched?.role).toBe("builder");
  });

  it("introduces a designer by their role", async () => {
    await join("+15550002222", ["designer, coffee", "abbab", "Palo Alto", "brand and product design for robotics startups"]);
    const founder = await join("+15550003333", ["founder, coffee", "abbab", "Menlo Park", "a robotics startup for warehouse picking"]);
    expect(founder.replies[0]).toContain("Found a designer near you who is");
    expect(founder.replies[0]).toContain("a designer working on brand and product design");
  });

  it("finds a designer when asked for one", async () => {
    await join("+15550004444", ["engineer, coffee", "abbab", "Palo Alto", "robotics software for warehouse picking"]);
    const designer = await join("+15550002222", ["designer, coffee", "abbab", "Palo Alto", "brand identity for coffee shops"]);
    expect(designer.replies[0]).toContain("Found an engineer near you");
    await text("no", "+15550002222");

    const me = "+15550003333";
    const joined = await join(me, ["founder, coffee", "abbab", "Menlo Park", "a robotics startup for warehouse picking"]);
    expect(joined.replies[0]).toContain("Found an engineer near you");
    await text("no", me);
    const asked = await text("coffee with a designer this week", me);
    expect(asked.replies[0]).toContain("Found a designer near you");
  });

  it("changes role by text", async () => {
    await join("+15550001111", ["engineer, coffee", "abbab", "Palo Alto", "robot arm firmware in rust"]);
    const changed = await text("actually I'm now a designer");
    expect(changed.replies).toEqual([T.updated]);
    expect(changed.user).toMatchObject({ kind: null, enriched: { role: "designer" }, onboarding_step: "ready" });
  });
});

describe("members with missing data", () => {
  it("lets someone in without a place, and asks for it when they want an intro", async () => {
    await join("+15550002222", ["engineer, coffee", "abbab", "Palo Alto", "robot arm firmware in rust"]);
    await text("START");
    await text("designer, coffee");
    await text("abbab");
    expect((await text("somewhere nice")).replies).toEqual([T.placeNotFound("somewhere nice")]);
    expect((await text("skip")).replies).toEqual([T.askOneLiner]);
    const done = await text("brand design for robotics startups");
    expect(done.user).toMatchObject({ onboarding_step: "ready", lat: null });
    expect(done.replies).toEqual([T.readyNoPlace(null, "brand design for robotics startups")]);
    expect(profileGaps(done.user!).join(" ")).toMatch(/Where you are/);

    const ask = await text("coffee this week");
    expect(ask.replies).toEqual([T.needPlace]);
    const placed = await text("Palo Alto");
    expect(placed.user).toMatchObject({ onboarding_step: "ready", city: "Palo Alto" });
    expect(placed.replies[0]).toContain("Found an engineer near you");
  });

  it("counts everyone who texted, and says why some are off the map", async () => {
    // finished, with a place, no site
    await join("+15550001111", ["engineer, coffee", "abbab", "Palo Alto", "robot arm firmware in rust"]);
    // finished, no place
    await join("+15550002222", ["designer, coffee", "abbab", "skip", "brand design for robotics startups"]);
    // stopped after the first answer
    await join("+15550003333", ["founder, hiring"]);
    // a browser tester, counted apart
    await handleTurn(store, { channel: "web", senderKey: "web:s1", text: "START" });

    expect(await store.memberStats()).toEqual({ members: 3, settingUp: 1, noPlace: 1, noSite: 2, onMap: 1, browser: 1 });
    expect((await store.mapPoints()).filter((point) => point.kind === "user")).toHaveLength(1);
  });
});

describe("matching across roles", () => {
  const person = (kind: Person["kind"], role: string | null, purposes: Person["purposes"]): Person => ({
    id: `${kind}-${role}`,
    kind,
    purposes,
    pitch: null,
    enriched: role ? { role } : null,
    lat: 0,
    lng: 0,
    embedding: null,
  });

  it("lets a founder hire a designer, and a designer be a cofounder", () => {
    const founder = person("founder", null, ["hiring"]);
    const designer = person(null, "designer", ["hiring"]);
    expect(purposeFit(founder, designer, "hiring")).toBeGreaterThan(0);
    expect(purposeFit(designer, founder, "hiring")).toBeGreaterThan(0);
    expect(purposeFit(founder, person("founder", null, []), "hiring")).toBe(0);
    expect(purposeFit(founder, designer, "cofounder")).toBeGreaterThan(0);
    expect(purposeFit(founder, person("engineer", null, []), "cofounder")).toBe(0);
  });
});
