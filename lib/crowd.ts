// A bigger demo pool. Each profile is made by holding the real onboarding
// chat with Moka's brain, with answers written from one company's public
// listing in the yc-oss directory (one-liner, industry, tags, location,
// hiring flag).
//
// They are saved as demo profiles (`is_demo = true`) with a private
// `prospects` row naming the company and its site (0004_prospects.sql). On
// the map each one is a plain "founder" pin; a member can invite it, which
// emails the company's own published address once. They are never texted,
// never counted as members, and the profile itself carries no person's name,
// company name or link. A company that removes itself never comes back.
//
// The chats run on a scratch in-memory store, so the public turns feed,
// the match table and the rate limits of the real database stay untouched;
// only the finished profile is written (scripts/seed-crowd.ts).

import { createHash } from "node:crypto";
import { handleTurn } from "./brain";
import { T } from "./brain/templates";
import type { NewUser, Store } from "./db";
import { embed } from "./llm";
import { profileWords } from "./matcher/fixtures";
import type { Enriched, Kind, Purpose, User } from "./types";

export const YC_LIST = "https://yc-oss.github.io/api/companies/all.json";

export type YcCompany = {
  name?: string;
  slug?: string;
  one_liner?: string;
  industry?: string;
  tags?: string[];
  all_locations?: string;
  isHiring?: boolean;
  status?: string;
  stage?: string;
  website?: string;
};

export type Persona = {
  senderKey: string;
  kind: Kind;
  purposes: Purpose[];
  place: string;
  pitch: string;
  vibe: string;
  enriched: Enriched;
};

function hash(text: string): Buffer {
  return createHash("sha256").update(text).digest();
}

/** "San Francisco, CA, USA; Remote" -> "San Francisco, CA, USA". */
function firstPlace(locations: string | undefined): string | null {
  const place = (locations ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part && !/^(remote|partly remote)$/i.test(part));
  return place && place.length <= 50 ? place : null;
}

/** One sentence, no URLs or handles, short enough to survive `cleanPitch` whole. */
function tidyPitch(oneLiner: string | undefined): string | null {
  const text = (oneLiner ?? "").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  if (text.length < 15 || text.length > 140) return null;
  if (/[.!?]\s|https?:|www\.|@|\.(com|io|ai|co)\b/i.test(text)) return null;
  return text;
}

/** The persona for one company, or null when its listing is too thin to use. Same company, same persona. */
export function personaFor(company: YcCompany): Persona | null {
  const slug = company.slug?.toLowerCase().replace(/[^a-z0-9-]/g, "");
  const place = firstPlace(company.all_locations);
  const pitch = tidyPitch(company.one_liner);
  if (!slug || !place || !pitch || company.status === "Inactive") return null;
  // Mentions of the company's own name would point at real people; skip those listings.
  if (company.name && company.name.length >= 3 && pitch.toLowerCase().includes(company.name.toLowerCase())) return null;

  const bytes = hash(`moka-crowd:${slug}`);
  // About one in three is an engineer, so "coffee with an engineer" has people to find.
  const kind: Kind = bytes[0] % 3 === 0 ? "engineer" : "founder";
  const purposes: Purpose[] =
    kind === "founder"
      ? company.isHiring
        ? ["hiring", "coffee"]
        : bytes[1] % 4 === 0
          ? ["cofounder", "coffee"]
          : ["coffee"]
      : bytes[1] % 2 === 0
        ? ["hiring", "coffee"]
        : ["coffee"];
  const vibe = [...bytes.subarray(2, 7)].map((byte) => (byte % 2 === 0 ? "a" : "b")).join("");
  return {
    senderKey: `demo:yc:${slug}`,
    kind,
    purposes,
    place,
    pitch,
    vibe,
    enriched: {
      one_liner: pitch,
      industry: company.industry ?? null,
      stage: kind === "founder" ? (company.stage?.toLowerCase() ?? null) : null,
      hiring: kind === "founder" ? Boolean(company.isHiring) : false,
      stack: [],
      skills: (company.tags ?? []).map((tag) => tag.toLowerCase().slice(0, 40)).slice(0, 6),
      founders: [],
    },
  };
}

/** Deterministic pick: usable listings, shuffled by a hash so the cities are mixed. */
export function pickPersonas(companies: YcCompany[]): Persona[] {
  const seen = new Set<string>();
  return companies
    .map(personaFor)
    .filter((persona): persona is Persona => {
      if (!persona || seen.has(persona.senderKey)) return false;
      seen.add(persona.senderKey);
      return true;
    })
    .sort((a, b) => hash(a.senderKey).compare(hash(b.senderKey)));
}

function opening(persona: Persona): string {
  const role = persona.kind === "founder" ? "founder" : "engineer";
  if (persona.purposes.includes("hiring")) return persona.kind === "founder" ? `${role}, hiring, and up for coffee` : `${role}, open to new roles and coffee`;
  if (persona.purposes.includes("cofounder")) return `${role}, looking for a cofounder, coffee too`;
  return `${role}, here for coffee`;
}

export type ChatLine = { from: "them" | "moka"; text: string };
export type ChatResult = { ok: true; user: User; transcript: ChatLine[] } | { ok: false; reason: string; transcript: ChatLine[] };

/**
 * Holds the onboarding chat on `scratch` and returns the profile Moka
 * ends up with. Stops with a reason as soon as Moka says something other
 * than the next onboarding step, so a parsing miss never becomes a
 * half-made profile.
 */
export async function chatWithMoka(scratch: Store, persona: Persona): Promise<ChatResult> {
  const transcript: ChatLine[] = [];
  const say = async (text: string) => {
    transcript.push({ from: "them", text });
    const result = await handleTurn(scratch, { channel: "web", senderKey: persona.senderKey, text });
    for (const reply of result.replies) transcript.push({ from: "moka", text: reply });
    return result;
  };
  const stop = (reason: string): ChatResult => ({ ok: false, reason, transcript });

  const start = await say("START");
  if (start.replies[0] !== T.welcome) return stop("no welcome");
  const kind = await say(opening(persona));
  if (kind.user?.onboarding_step !== "asked_vibe") return stop("role not understood");
  const vibe = await say(persona.vibe);
  if (vibe.user?.onboarding_step !== "asked_pitch") return stop("vibe check not understood");
  const place = await say(`no site yet, ${persona.place}`);
  if (place.user?.onboarding_step !== "asked_oneliner") return stop(`place not found: ${persona.place}`);
  const pitch = await say(persona.pitch);
  const user = pitch.user;
  if (user?.onboarding_step !== "ready") return stop("pitch not accepted");
  if (user.kind !== persona.kind) return stop(`role read as ${user.kind}`);
  return { ok: true, user, transcript };
}

/** The row to save: what Moka learned in the chat, plus the listing's facts, marked as a demo profile. */
export async function demoProfile(user: User, persona: Persona): Promise<NewUser> {
  return {
    // Demo profiles sit on the iMessage side of the pool like the 8 fixtures do; `is_demo` keeps them from ever being texted.
    channel: "imessage",
    sender_key: persona.senderKey,
    display_name: null,
    kind: user.kind,
    purposes: user.purposes,
    pitch: user.pitch,
    url: null,
    enriched: persona.enriched,
    personality: user.personality,
    city: user.city,
    lat: user.lat,
    lng: user.lng,
    onboarding_step: "ready",
    embedding: await embed(profileWords(user.kind, user.pitch, persona.enriched)),
    opted_in_at: new Date().toISOString(),
    is_demo: true,
  };
}
