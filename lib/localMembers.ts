// Made-up members for local testing: `MOKA_LOCAL_MEMBERS=556 npm run dev`.
//
// Unlike the demo profiles these are ordinary members (`is_demo` false), so
// the real matching path, the member count and the map can be exercised
// with a full pool. They exist only in the in-memory store of a dev server
// or a test run: `localMemberCount()` is 0 in a production build and on
// Vercel, and nothing here can write to Supabase. Their sender keys are
// `local:member-NNN`, not phone numbers, so nothing can ever text them.
// Everything is generated from the lists below: no network, same result every run.
//
// Each member comes with the onboarding chat that would have produced the
// profile: what they texted, in varied wording, and what Moka answered,
// timed so the 556 sign-ups are spread over the two hours before the
// server started. lib/localMembers.test.ts replays every chat through the
// real brain and checks it yields exactly the stored profile.

import { T } from "./brain/templates";
import { localEmbedding } from "./llm";
import { profileWords } from "./matcher/fixtures";
import { personalityFromLetters, type Personality } from "./personality";
import type { Enriched, Kind, Purpose } from "./types";

export type LocalChatLine = { direction: "in" | "out"; body: string; at: string };

/** The sign-ups land inside this window, ending when the server starts. */
export const LOCAL_WINDOW_MS = 2 * 60 * 60 * 1000;
/** No chat runs longer than this, so every message stays inside the window. */
const LONGEST_CHAT_MS = 6 * 60 * 1000;

export type LocalMember = {
  sender_key: string;
  /** Null when they never said their name; Moka only knows what it was told. */
  display_name: string | null;
  kind: Kind;
  purposes: Purpose[];
  pitch: string;
  enriched: Enriched;
  personality: Personality;
  city: string;
  lat: number;
  lng: number;
  embedding: number[];
  /** Their first text. */
  created_at: string;
  /** Moka's last reply: the moment they were in. */
  ready_at: string;
  last_inbound_at: string;
  chat: LocalChatLine[];
};

const NAMES = [
  "Ada", "Bao", "Carmen", "Dario", "Elif", "Farid", "Greta", "Hana", "Idris", "Jun", "Kavya", "Leo", "Mina", "Nico", "Oksana",
  "Pablo", "Quinn", "Rosa", "Sami", "Tove", "Uma", "Viktor", "Wen", "Ximena", "Yusuf", "Zara", "Anouk", "Bram", "Chidi", "Dara",
  "Emre", "Freya", "Goran", "Hira", "Ines", "Jonas", "Keiko", "Lior", "Mateo", "Nadia", "Omar", "Petra", "Rafa", "Sana", "Tariq",
];

const THINGS: Array<{ what: string[]; industry: string; skills: string[]; who: string[] }> = [
  { what: ["payroll", "same-day payroll", "payroll and tax filing"], industry: "fintech", skills: ["payments", "compliance"], who: ["dental clinics", "restaurants", "construction crews", "small law firms", "home care agencies", "daycares"] },
  { what: ["scheduling software", "online booking", "shift scheduling"], industry: "saas", skills: ["calendars", "typescript"], who: ["physical therapy clinics", "hair salons", "tutoring centers", "hvac contractors", "vet clinics", "climbing gyms"] },
  { what: ["an inventory tracker", "inventory forecasting", "a reorder assistant"], industry: "logistics", skills: ["supply chain", "postgres"], who: ["bike shops", "craft breweries", "food trucks", "hardware startups", "independent pharmacies", "florists"] },
  { what: ["a voice agent", "an ai receptionist", "after-hours phone answering"], industry: "ai", skills: ["speech", "llms"], who: ["auto repair shops", "property managers", "dental clinics", "restaurants taking reservations", "insurance brokers", "vet clinics"] },
  { what: ["claims automation", "claims triage", "a claims intake tool"], industry: "insurance", skills: ["ocr", "workflow"], who: ["small insurers", "auto body shops", "workers' comp carriers", "pet insurers", "dental billing teams"] },
  { what: ["a billing api", "usage metering", "invoicing infrastructure"], industry: "fintech", skills: ["payments", "go"], who: ["usage-based saas companies", "ai startups", "telecom resellers", "marketplaces", "developer tools companies"] },
  { what: ["route planning", "dispatch software", "delivery routing"], industry: "logistics", skills: ["optimization", "maps"], who: ["freight brokers", "food banks", "flower delivery", "field service crews", "school bus fleets", "last-mile couriers"] },
  { what: ["an observability stack", "cost monitoring", "an incident debugger"], industry: "infrastructure", skills: ["rust", "kubernetes"], who: ["gpu clusters", "data pipelines", "edge devices", "game servers", "llm apps", "robot fleets"] },
  { what: ["a data warehouse sync", "reporting dashboards", "a data pipeline"], industry: "infrastructure", skills: ["etl", "sql"], who: ["shopify stores", "clinical trial sites", "hotel groups", "nonprofits", "franchise owners"] },
  { what: ["a tutoring app", "an ai study partner", "practice tests"], industry: "education", skills: ["mobile", "react native"], who: ["community college students", "kids learning to read", "nursing students", "high school math", "adult english learners"] },
  { what: ["lab notebooks", "experiment tracking", "sample management"], industry: "biotech", skills: ["python", "data"], who: ["research labs", "synthetic biology startups", "materials science teams", "university core facilities"] },
  { what: ["a robotics simulator", "a testing harness", "fleet software"], industry: "robotics", skills: ["c++", "physics"], who: ["warehouse robots", "farm equipment makers", "drone startups", "surgical robotics teams"] },
  { what: ["energy monitoring", "energy bill audits", "load forecasting"], industry: "climate", skills: ["iot", "embedded"], who: ["solar installers", "cold storage warehouses", "apartment buildings", "family farms", "small factories", "school districts"] },
  { what: ["a code review bot", "a ci speedup tool", "automated test writing"], industry: "developer tools", skills: ["llms", "git"], who: ["indie game studios", "embedded teams", "data science teams", "open source maintainers", "mobile teams"] },
  { what: ["patient intake forms", "insurance eligibility checks", "appointment reminders"], industry: "healthcare", skills: ["hipaa", "forms"], who: ["dental clinics", "physical therapy clinics", "urgent care centers", "therapists in private practice", "vet clinics"] },
  { what: ["fraud detection", "chargeback handling", "identity checks"], industry: "fintech", skills: ["ml", "risk"], who: ["credit unions", "online marketplaces", "ticket resellers", "neobanks", "payroll providers"] },
];

const CITIES = [
  { city: "San Francisco", lat: 37.7749, lng: -122.4194 },
  { city: "Palo Alto", lat: 37.4419, lng: -122.143 },
  { city: "Oakland", lat: 37.8044, lng: -122.2712 },
  { city: "New York", lat: 40.7128, lng: -74.006 },
  { city: "Brooklyn", lat: 40.6782, lng: -73.9442 },
  { city: "Seattle", lat: 47.6062, lng: -122.3321 },
  { city: "Austin", lat: 30.2672, lng: -97.7431 },
  { city: "Boston", lat: 42.3601, lng: -71.0589 },
  { city: "Los Angeles", lat: 34.0522, lng: -118.2437 },
  { city: "London", lat: 51.5072, lng: -0.1276 },
  { city: "Berlin", lat: 52.52, lng: 13.405 },
  { city: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  { city: "Toronto", lat: 43.6532, lng: -79.3832 },
  { city: "Singapore", lat: 1.3521, lng: 103.8198 },
];

// What people text. Every line here is read by the keyword rules in
// lib/brain/intents.ts, so none of it depends on a model.
const OPENERS = ["START", "START", "START", "Start", "start", "hey", "hi", "hello"];
const INTROS = [(name: string) => `I'm ${name}, `, (name: string) => `this is ${name}. `, (name: string) => `my name is ${name}, `];
const ROLE_LINES: Record<string, string[]> = {
  "founder:hiring": [
    "founder, hiring, and up for coffee",
    "founder. hiring engineers right now, coffee works too",
    "founder here, mostly hiring but happy to grab coffee",
  ],
  "founder:cofounder": [
    "founder looking for a cofounder, coffee too",
    "founder. need a co-founder honestly, but coffee is good",
    "founder, searching for a technical cofounder and open to coffee",
  ],
  "founder:coffee": ["founder, here for coffee", "founder, just coffee chats for now", "founder, would love to meet other builders"],
  "engineer:hiring": [
    "engineer, open to new roles and coffee",
    "software engineer, looking for work, coffee too",
    "engineer. quietly looking at new roles, coffee is fine",
  ],
  "engineer:coffee": ["engineer, here for coffee", "engineer, just want to meet people building things", "backend engineer, coffee"],
};
const VIBE_FORMS = [
  (v: string) => v,
  (v: string) => v,
  (v: string) => v.toUpperCase(),
  (v: string) => v.split("").join(" "),
  (v: string) => v.toUpperCase().split("").join(", "),
  (v: string) => v.split("").map((letter, i) => `${i + 1}${letter}`).join(" "),
];
const PLACE_FORMS = [
  (city: string) => `no site yet, ${city}`,
  (city: string) => `no site yet, ${city}`,
  (city: string) => `no website yet, ${city}`,
  (city: string) => `don't have a site yet, I'm in ${city}`,
  (city: string) => `not yet, ${city}`,
  (city: string) => `stealth, ${city}`,
];

/** Small deterministic generator (mulberry32), so every run builds the same people. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How many local members to add: 0 unless asked for, and always 0 in a production build or on Vercel. */
export function localMemberCount(env: NodeJS.ProcessEnv = process.env): number {
  if (env.NODE_ENV === "production" || env.VERCEL || env.VERCEL_ENV) return 0;
  const count = Number.parseInt(env.MOKA_LOCAL_MEMBERS ?? "", 10);
  return Number.isFinite(count) && count > 0 ? Math.min(count, 5000) : 0;
}

export function localMembers(count: number, now = new Date()): LocalMember[] {
  const next = random(556);
  const pick = <Item>(list: Item[]): Item => list[Math.floor(next() * list.length)];
  const between = (low: number, high: number) => low + Math.floor(next() * (high - low));
  const windowStart = now.getTime() - LOCAL_WINDOW_MS;
  return Array.from({ length: count }, (_, index) => {
    const kind: Kind = next() < 0.4 ? "engineer" : "founder";
    const thing = pick(THINGS);
    const hiring = kind === "founder" && next() < 0.4;
    const purposes: Purpose[] =
      kind === "founder"
        ? hiring
          ? ["hiring", "coffee"]
          : next() < 0.25
            ? ["cofounder", "coffee"]
            : ["coffee"]
        : next() < 0.5
          ? ["hiring", "coffee"]
          : ["coffee"];
    const pitch = `${pick(thing.what)} for ${pick(thing.who)}`;
    const place = pick(CITIES);
    const enriched: Enriched = {
      one_liner: pitch,
      industry: thing.industry,
      stage: kind === "founder" ? pick(["pre-seed", "seed", "series a"]) : null,
      hiring,
      stack: [],
      skills: thing.skills,
      founders: [],
    };
    const vibe = Array.from({ length: 5 }, () => (next() < 0.5 ? "a" : "b")).join("");
    const personality = personalityFromLetters(vibe);

    // The chat. About 7 in 10 people say their name; Moka knows no name otherwise.
    const name = next() < 0.7 ? pick(NAMES) : null;
    const roleLine = pick(ROLE_LINES[`${kind}:${purposes[0]}`]);
    const theirs = [
      pick(OPENERS),
      name ? `${pick(INTROS)(name)}${roleLine}` : roleLine,
      pick(VIBE_FORMS)(vibe),
      pick(PLACE_FORMS)(place.city),
      next() < 0.3 ? `${pitch}.` : pitch,
    ];
    const mokas = [T.welcome, T.vibeCheck, T.vibeDone(personality.archetype), T.askOneLiner, T.readyNoMatch(kind, pitch)];
    // People take a while to answer (longest on the vibe check and the pitch); Moka answers in a second or two.
    const thinking = [0, between(8_000, 45_000), between(20_000, 75_000), between(10_000, 50_000), between(15_000, 80_000)];
    let clock = windowStart + between(0, LOCAL_WINDOW_MS - LONGEST_CHAT_MS);
    const chat: LocalChatLine[] = [];
    theirs.forEach((body, step) => {
      clock += thinking[step];
      chat.push({ direction: "in", body, at: new Date(clock).toISOString() });
      clock += between(900, 3_200);
      chat.push({ direction: "out", body: mokas[step], at: new Date(clock).toISOString() });
    });

    return {
      sender_key: `local:member-${String(index + 1).padStart(3, "0")}`,
      display_name: name,
      kind,
      purposes,
      pitch,
      enriched,
      personality,
      city: place.city,
      // spread over roughly 10 km around the city centre
      lat: place.lat + (next() - 0.5) * 0.18,
      lng: place.lng + (next() - 0.5) * 0.18,
      embedding: localEmbedding(profileWords(kind, pitch, enriched)),
      created_at: chat[0].at,
      ready_at: chat[chat.length - 1].at,
      last_inbound_at: chat[chat.length - 2].at,
      chat,
    };
  });
}
