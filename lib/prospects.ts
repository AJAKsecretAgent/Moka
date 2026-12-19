// The builder map's invites. A pin is a member or a prospect (a founder at a
// real company that has not joined; see 0004_prospects.sql). The map shows
// both the same way, so "Invite for coffee" answers the same way for both.
//
// Member: Moka texts them the intro (or once their current one is settled).
// Prospect: Moka emails the company's own published address once, ever.
//   "START <code>" by text claims the pin: it becomes their real profile
//   and the first person who invited them gets the intro.
//   The email's remove link takes the pin off the map for good.
// Nobody is texted before they text Moka first.

import { removeToken } from "./auth";
import { config } from "./config";
import { OPEN_PROSPECT, type Store } from "./db";
import { sendEmail } from "./mailer";
import { haversineKm, MAX_KM, pitchPhrase } from "./matcher";
import { roleNoun } from "./roles";
import { firstName, T } from "./brain/templates";
import type { Invite, MatchRow, Prospect, User } from "./types";

export const INVITES_PER_DAY = 3;
export const SENT = "Sent. If they're up for it, Moka will set up the group chat.";
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** "START K7Q2M9": the text that claims a pin. */
export const CLAIM_TEXT = /^start\s+([a-z0-9]{6})[.!]*$/i;

export type InviteResult = { ok: boolean; message: string; background?: Promise<void> };

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function located(user: User): { lat: number; lng: number } | null {
  return user.lat !== null && user.lng !== null ? { lat: user.lat, lng: user.lng } : null;
}

/** True when the person has an intro waiting on their answer. */
function busy(matches: MatchRow[], userId: string): boolean {
  return matches.some(
    (match) => (match.status === "proposed" && match.user_a === userId) || (match.status === "a_yes" && match.user_b === userId),
  );
}

function doing(user: User): string {
  const pitch = user.pitch ? pitchPhrase(user.pitch) : null;
  if (!pitch) return "building something nearby";
  return user.kind === "founder" ? `building ${pitch}` : `working on ${pitch}`;
}

// ------------------------------------------------------------ the invite

/** "Invite for coffee" on a pin, by a signed-in member. */
export async function invite(store: Store, inviter: User, targetId: string, now = new Date()): Promise<InviteResult> {
  const here = located(inviter);
  if (inviter.onboarding_step !== "ready" || !inviter.opted_in_at || !here) {
    return { ok: false, message: "Finish your profile by text first, including where you are." };
  }
  if (targetId === inviter.id) return { ok: false, message: "That's you." };
  const target = await store.getUser(targetId);
  const there = target ? located(target) : null;
  const prospect = target?.is_demo ? await store.getProspect(target.id) : null;
  const onMap = target && there && target.opted_in_at && (target.is_demo ? prospect && OPEN_PROSPECT.includes(prospect.status) : true);
  if (!target || !there || !onMap) return { ok: false, message: "That pin isn't there anymore." };
  if (haversineKm(here, there) > MAX_KM) return { ok: false, message: "That's too far for coffee. Invites reach 30 miles from you." };

  const used = await store.rateLimitHit(`invite:${inviter.id}`, startOfUtcDay(now));
  if (used > INVITES_PER_DAY) return { ok: false, message: `That's ${INVITES_PER_DAY} invites today. More tomorrow.` };

  if (!(await store.addInvite(inviter.id, target.id))) return { ok: true, message: SENT };
  const background = target.is_demo ? contactProspect(store, target.id, inviter) : offerAndText(store, target);
  return { ok: true, message: SENT, background: background.catch((error) => console.error("[invite]", error instanceof Error ? error.message : error)) };
}

/**
 * Turns the oldest waiting invite to `target` into an intro, unless they
 * already have one waiting on them. Returns the question for `target`
 * ("There's an engineer near you who ..."), or null.
 */
export async function offerWaiting(store: Store, target: User): Promise<string | null> {
  if (busy(await store.openMatchesFor(target.id), target.id)) return null;
  for (const waiting of await store.waitingInvites(target.id)) {
    const inviter = await store.getUser(waiting.inviter);
    if (!inviter || inviter.onboarding_step !== "ready" || !inviter.opted_in_at) {
      await store.updateInvite(waiting.id, { status: "dropped" });
      continue;
    }
    const aboutInviter = doing(inviter);
    await store.createMatch({
      user_a: inviter.id,
      user_b: target.id,
      purpose: "coffee",
      score: 1,
      rationale_a: doing(target),
      rationale_b: aboutInviter,
      opener: "{me}, meet {them}. You found each other on the Moka map.",
      // The inviter said yes by inviting.
      status: "a_yes",
    });
    await store.updateInvite(waiting.id, { status: "matched" });
    return T.mirror(firstName(inviter.display_name), roleNoun(inviter), aboutInviter);
  }
  return null;
}

async function offerAndText(store: Store, target: User): Promise<void> {
  const text = await offerWaiting(store, target);
  if (!text) return;
  // Imported here: lib/brain/execute pulls in Linq and Luxor.
  const { deliver } = await import("./brain/execute");
  await deliver(store, target, text, "proactive");
}

/** Daily (from /api/cron): invites that waited for a member's earlier intro to settle. */
export async function processWaitingInvites(store: Store): Promise<number> {
  const targets = new Set((await store.waitingInvites()).map((waiting: Invite) => waiting.target));
  let offered = 0;
  for (const id of targets) {
    const target = await store.getUser(id);
    if (!target || target.is_demo) continue;
    const text = await offerWaiting(store, target);
    if (!text) continue;
    const { deliver } = await import("./brain/execute");
    if (await deliver(store, target, text, "proactive")) offered++;
  }
  return offered;
}

// ------------------------------------------------------------ the email

export function claimCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

/** "app.acme.co.uk" -> "acme.co.uk", "www.acme.com" -> "acme.com". */
export function baseDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  const take = labels.length >= 3 && labels.at(-1)!.length === 2 && /^(co|com|ac|org|net|gov|edu)$/.test(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-take).join(".");
}

const SKIP_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|privacy|legal|abuse|security|dmca|unsubscribe|careers|jobs|press|media|billing|example|you|your|name|email|user|sentry)/i;
const PREFERRED = ["founders", "founder", "hello", "hi", "hey", "team", "contact", "info", "support"];

/** The best address the company publishes on its own domain, from text that has already been fetched. */
export function pickAddress(pages: string[], host: string): string | null {
  const domain = baseDomain(host);
  const found = new Set<string>();
  for (const page of pages) {
    for (const match of page.matchAll(/(?:mailto:)?([a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
      const address = match[1].toLowerCase().replace(/\.+$/, "");
      const [local, at] = address.split("@");
      if (!local || SKIP_LOCAL.test(local) || baseDomain(at) !== domain) continue;
      found.add(address);
    }
  }
  const all = [...found];
  for (const word of PREFERRED) {
    const hit = all.find((address) => address.split("@")[0] === word);
    if (hit) return hit;
  }
  return all.sort()[0] ?? null;
}

type Fetcher = (url: string) => Promise<string | null>;

const fetchPage: Fetcher = async (url) => {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
      headers: { "User-Agent": "MokaBot/1.0 (finds a published contact address once, when a member sends an invite)" },
    });
    if (!response.ok || !/text\/html|text\/plain/.test(response.headers.get("content-type") ?? "")) return null;
    return (await response.text()).slice(0, 600_000);
  } catch {
    return null;
  }
};

/** Reads the home, contact and about pages of the company's own site. */
export async function findContactEmail(website: string, fetcher: Fetcher = fetchPage): Promise<string | null> {
  let base: URL;
  try {
    base = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") return null;
  const pages: string[] = [];
  for (const path of ["/", "/contact", "/about", "/team", "/company"]) {
    const page = await fetcher(new URL(path, base.origin).toString());
    if (page) pages.push(page);
    const address = pickAddress(pages, base.hostname);
    if (address && PREFERRED.includes(address.split("@")[0])) return address;
  }
  return pickAddress(pages, base.hostname);
}

export function inviteEmail(inviter: User, prospect: Prospect, code: string, removeUrl: string, number: string, postal: string) {
  const who = roleNoun(inviter).replace(/^someone$/, "a builder");
  const where = inviter.city ? ` in ${inviter.city}` : " near you";
  const team = prospect.company ? `${prospect.company} team` : "there";
  const sms = `sms:${number}&body=${encodeURIComponent(`START ${code}`)}`;
  const subject = `Coffee with ${who}${where}?`;
  const lines = [
    `Hi ${team},`,
    "",
    `${who.charAt(0).toUpperCase()}${who.slice(1)}${where} who is ${doing(inviter)} would like to grab coffee with one of your founders.`,
    "",
    "Moka is a free iMessage service that sets up one coffee at a time between founders and engineers who live near each other. No app, no profile to fill in.",
    "",
    `Interested? Text START ${code} to ${number}. Moka opens a group chat with you both and a poll for where to meet.`,
    "",
    `Not interested? This removes your company from Moka, and Moka will never email you again: ${removeUrl}`,
    "",
    "This is the only email Moka will send you.",
    "",
    "Moka",
    postal,
  ];
  const html = `<p>Hi ${escape(team)},</p>
<p>${escape(lines[2])}</p>
<p>${escape(lines[4])}</p>
<p>Interested? Text <strong>START ${code}</strong> to ${escape(number)} (<a href="${escape(sms)}">tap on your phone</a>). Moka opens a group chat with you both and a poll for where to meet.</p>
<p>Not interested? <a href="${escape(removeUrl)}">Remove your company from Moka</a>, and Moka will never email you again.</p>
<p>This is the only email Moka will send you.</p>
<p style="color:#777;font-size:12px">Moka · ${escape(postal)}</p>`;
  return { subject, text: lines.join("\n"), html };
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * Emails a prospect once, ever. The step from `new` to `emailing` is one
 * atomic update, so two invites at once still send one email. When the
 * site publishes no address on its own domain, the pin leaves the map.
 */
export async function contactProspect(store: Store, prospectId: string, inviter: User, fetcher?: Fetcher): Promise<void> {
  if (!(await store.moveProspect(prospectId, ["new"], { status: "emailing" }))) return;
  const back = () => store.moveProspect(prospectId, ["emailing"], { status: "new" });
  try {
    const prospect = await store.getProspect(prospectId);
    const number = config.linqFromNumber;
    const base = config.appUrl ?? `http://localhost:${process.env.PORT ?? 3000}`;
    const token = removeToken(prospectId);
    if (!prospect || !number || !token) {
      console.warn("[invite] needs LINQ_FROM_NUMBER and AUTH_SECRET to email a prospect");
      await back();
      return;
    }
    const address = prospect.contact_email ?? (prospect.website ? await findContactEmail(prospect.website, fetcher) : null);
    if (!address) {
      await store.moveProspect(prospectId, ["emailing"], { status: "no_address" });
      for (const waiting of await store.waitingInvites(prospectId)) await store.updateInvite(waiting.id, { status: "dropped" });
      return;
    }
    const code = claimCode();
    const removeUrl = `${base}/remove/${token}`;
    const email = inviteEmail(inviter, prospect, code, removeUrl, number, config.postalAddress ?? "(postal address not set)");
    const outcome = await sendEmail({ to: address, ...email, unsubscribe: removeUrl });
    if (outcome === "off") {
      await back();
      return;
    }
    await store.moveProspect(prospectId, ["emailing"], {
      status: "emailed",
      claim_code: code,
      contact_email: address,
      emailed_at: new Date().toISOString(),
    });
  } catch (error) {
    await back();
    throw error;
  }
}

// ------------------------------------------------------------ claim and remove

/** Takes the pin off the map: no place, no profile, never offered again. */
async function clearPin(store: Store, prospectId: string): Promise<void> {
  await store.updateUser(prospectId, {
    opted_in_at: null,
    lat: null,
    lng: null,
    city: null,
    pitch: null,
    enriched: null,
    embedding: null,
    personality: null,
  });
}

/** The remove link. True when the pin is gone (also when it already was). */
export async function removeProspect(store: Store, prospectId: string): Promise<boolean> {
  const prospect = await store.getProspect(prospectId);
  if (!prospect) return false;
  if (prospect.status === "removed") return true;
  if (prospect.status === "claimed") return true; // it is a member now; they leave by text
  await store.moveProspect(prospectId, ["new", "emailing", "emailed", "no_address"], { status: "removed", claim_code: null });
  await clearPin(store, prospectId);
  for (const waiting of await store.waitingInvites(prospectId)) await store.updateInvite(waiting.id, { status: "dropped" });
  return true;
}

/** "START <code>": remembers who is claiming which pin. False for an unknown or used code. */
export async function attachClaim(store: Store, user: User, code: string): Promise<boolean> {
  const prospect = await store.getProspectByCode(code.toUpperCase());
  if (!prospect || prospect.status !== "emailed") return false;
  return store.moveProspect(prospect.user_id, ["emailed"], { claimed_by: user.id });
}

/**
 * Once the claimer is ready: their real profile replaces the pin, the
 * invites to the pin move to them, and the oldest becomes their first
 * intro. Returns that question, or null.
 */
export async function finishClaim(store: Store, user: User): Promise<string | null> {
  const prospect = await store.prospectClaimedBy(user.id);
  if (!prospect || !(await store.moveProspect(prospect.user_id, ["emailed"], { status: "claimed", claim_code: null }))) return null;
  await clearPin(store, prospect.user_id);
  for (const waiting of await store.waitingInvites(prospect.user_id)) {
    if (waiting.inviter === user.id) await store.updateInvite(waiting.id, { status: "dropped" });
    else await store.updateInvite(waiting.id, { target: user.id });
  }
  return offerWaiting(store, user);
}
