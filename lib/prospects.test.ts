import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { readRemoveToken, removeToken } from "./auth";
import { handleTurn } from "./brain/index";
import { MemoryStore } from "./db";
import { baseDomain, contactProspect, findContactEmail, invite, INVITES_PER_DAY, pickAddress, removeProspect, SENT } from "./prospects";
import type { User } from "./types";

for (const key of ["OPENAI_API_KEY", "LINQ_API_KEY", "LUXOR_AUTH_TOKEN", "SUPABASE_URL", "MOKA_LOCAL_MEMBERS", "SMTP_USER", "SMTP_PASS"]) {
  delete process.env[key];
}

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
  vi.stubEnv("LINQ_FROM_NUMBER", "+14152945555");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const text = (body: string, phone: string) => handleTurn(store, { channel: "imessage", senderKey: phone, text: body });

async function join(phone: string, lines: string[]) {
  let last = await text("START", phone);
  for (const line of lines) last = await text(line, phone);
  return last;
}

async function member(phone = "+15550001111"): Promise<User> {
  const done = await join(phone, ["engineer, coffee", "abbab", "Palo Alto", "robot arm firmware in rust"]);
  return done.user!;
}

/** A pin made from a company listing, in Menlo Park. */
async function prospect(slug = "acme", website: string | null = "https://acme.dev") {
  const pin = await store.createUser({
    channel: "imessage",
    sender_key: `demo:yc:${slug}`,
    kind: "founder",
    pitch: "a robotics simulator",
    city: "Menlo Park",
    lat: 37.4529,
    lng: -122.1817,
    onboarding_step: "ready",
    opted_in_at: new Date().toISOString(),
    is_demo: true,
  });
  await store.upsertProspect({ user_id: pin.id, slug, company: "Acme", website });
  return pin;
}

const site = (pages: Record<string, string>) => async (url: string) => pages[new URL(url).pathname] ?? null;

describe("the map", () => {
  it("shows founders and engineers only, never says who joined, and never shows the made-up pool", async () => {
    const me = await member();
    const pin = await prospect();
    await join("+15550002222", ["designer, coffee", "abbab", "Palo Alto", "brand design for robotics"]);
    const points = await store.mapPoints();
    expect(points.map((point) => point.kind).sort()).toEqual(["engineer", "founder"]);
    expect(points.map((point) => point.id).sort()).toEqual([me.id, pin.id].sort());
    for (const point of points) expect(Object.keys(point).sort()).toEqual(["id", "kind", "lat", "lng"]);
  });
});

describe("inviting a pin that has not joined", () => {
  it("emails the published address once, however many people invite", async () => {
    const me = await member();
    const other = await member("+15550003333");
    const pin = await prospect();
    const html = '<a href="mailto:noreply@acme.dev">x</a> <a href="mailto:hello@acme.dev">Say hi</a> jane@gmail.com';
    vi.stubGlobal("fetch", vi.fn(async () => new Response(html, { headers: { "content-type": "text/html" } })));
    const info = vi.mocked(console.info);

    const first = await invite(store, me, pin.id);
    expect(first).toMatchObject({ ok: true, message: SENT });
    await first.background;
    const after = await store.getProspect(pin.id);
    expect(after).toMatchObject({ status: "emailed", contact_email: "hello@acme.dev" });
    expect(after!.claim_code).toMatch(/^[A-Z2-9]{6}$/);
    const mail = info.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("hello@acme.dev"));
    expect(mail).toHaveLength(1);
    expect(mail[0]).toContain(`START ${after!.claim_code}`);
    expect(mail[0]).toContain("/remove/");
    expect(mail[0]).not.toMatch(/\+1555/); // never the inviter's number

    const second = await invite(store, other, pin.id);
    expect(second.message).toBe(SENT);
    await second.background;
    expect(info.mock.calls.filter((call) => String(call[0]).includes("hello@acme.dev"))).toHaveLength(1);
  });

  it("takes the pin off the map when the site publishes no address of its own", async () => {
    const me = await member();
    const pin = await prospect();
    await store.addInvite(me.id, pin.id);
    await contactProspect(store, pin.id, me, site({ "/": "write to someone@gmail.com" }));
    expect((await store.getProspect(pin.id))!.status).toBe("no_address");
    expect((await store.mapPoints()).some((point) => point.id === pin.id)).toBe(false);
    expect(await store.waitingInvites(pin.id)).toHaveLength(0);
  });

  it("answers the same way for a member and for a pin that has not joined", async () => {
    const me = await member();
    const other = await member("+15550003333");
    const pin = await prospect("acme", null);
    const toMember = await invite(store, me, other.id);
    const toPin = await invite(store, me, pin.id);
    expect(toMember.message).toBe(toPin.message);
  });

  it("allows a few invites a day, only nearby, only from finished profiles", async () => {
    const me = await member();
    const pins = await Promise.all(["a1", "a2", "a3", "a4"].map((slug) => prospect(slug, null)));
    for (const pin of pins.slice(0, INVITES_PER_DAY)) expect((await invite(store, me, pin.id)).ok).toBe(true);
    expect((await invite(store, me, pins[3].id)).ok).toBe(false);

    const far = await store.createUser({ channel: "imessage", sender_key: "demo:yc:far", kind: "founder", lat: 40.71, lng: -74.0, onboarding_step: "ready", opted_in_at: new Date().toISOString(), is_demo: true });
    await store.upsertProspect({ user_id: far.id, slug: "far", company: null, website: null });
    const fresh = await member("+15550004444");
    expect((await invite(store, fresh, far.id)).message).toMatch(/too far/);

    const halfway = (await text("START", "+15550005555")).user!;
    expect((await invite(store, halfway, pins[0].id)).ok).toBe(false);
  });
});

describe("claim", () => {
  it("START <code> turns the pin into a real profile, and the inviter is the first intro", async () => {
    const me = await member();
    const pin = await prospect();
    await store.addInvite(me.id, pin.id);
    await contactProspect(store, pin.id, me, site({ "/contact": "founders@acme.dev" }));
    const { claim_code } = (await store.getProspect(pin.id))!;

    const phone = "+16505550199";
    expect((await text(`START ${claim_code!.toLowerCase()}`, phone)).replies[0]).toMatch(/I'm Moka/);
    await text("founder, coffee", phone);
    const done = await text("abbab", phone);
    expect(done.user!.onboarding_step).toBe("asked_pitch");
    await text("Menlo Park", phone);
    const ready = await text("a robotics simulator for warehouses", phone);
    expect(ready.user!.onboarding_step).toBe("ready");
    expect(ready.replies[0]).toMatch(/You're in\.[\s\S]*an engineer near you who is working on .* would like to grab coffee/);

    // The pin is gone, the real profile is on the map in its place.
    expect((await store.getProspect(pin.id))!.status).toBe("claimed");
    const ids = (await store.mapPoints()).map((point) => point.id);
    expect(ids).not.toContain(pin.id);
    expect(ids).toContain(ready.user!.id);

    // They say yes: both are in, so the group opens.
    const yes = await text("yes", phone);
    expect(yes.actions.map((action) => action.type)).toEqual(["notify", "create_group"]);
  });

  it("ignores a wrong code and still welcomes them", async () => {
    const reply = await text("START ZZZZZZ", "+16505550100");
    expect(reply.replies[0]).toMatch(/I'm Moka/);
  });
});

describe("remove", () => {
  it("takes the pin off the map for good, through a signed link", async () => {
    const me = await member();
    const pin = await prospect();
    await store.addInvite(me.id, pin.id);
    const token = removeToken(pin.id)!;
    expect(readRemoveToken(token)).toBe(pin.id);
    expect(readRemoveToken(token.replace(/.$/, (c) => (c === "0" ? "1" : "0")))).toBeNull();

    expect(await removeProspect(store, pin.id)).toBe(true);
    expect((await store.getProspect(pin.id))!.status).toBe("removed");
    expect((await store.mapPoints()).some((point) => point.id === pin.id)).toBe(false);
    expect(await store.waitingInvites(pin.id)).toHaveLength(0);
    expect((await invite(store, me, pin.id)).ok).toBe(false);
    // Never emailed afterwards.
    await contactProspect(store, pin.id, me, site({ "/": "hello@acme.dev" }));
    expect((await store.getProspect(pin.id))!.status).toBe("removed");
  });
});

describe("finding the address", () => {
  it("keeps only addresses on the company's own domain, role addresses first", () => {
    expect(baseDomain("www.acme.co.uk")).toBe("acme.co.uk");
    expect(baseDomain("app.acme.dev")).toBe("acme.dev");
    expect(pickAddress(["jane@acme.dev, hello@acme.dev, logo@2x.png, hi@other.com"], "www.acme.dev")).toBe("hello@acme.dev");
    expect(pickAddress(["privacy@acme.dev noreply@acme.dev"], "acme.dev")).toBeNull();
    expect(pickAddress(["jane@acme.dev"], "acme.dev")).toBe("jane@acme.dev");
  });

  it("stops at the first page with a role address", async () => {
    const seen: string[] = [];
    const address = await findContactEmail("acme.dev", async (url) => {
      seen.push(new URL(url).pathname);
      return url.endsWith("/contact") ? "team@acme.dev" : "nothing here";
    });
    expect(address).toBe("team@acme.dev");
    expect(seen).toEqual(["/", "/contact"]);
  });
});
