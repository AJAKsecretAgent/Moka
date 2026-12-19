// The brain: one deterministic state machine shared by iMessage and the
// browser tester. `handleTurn` stores the inbound turn, decides what to say
// and returns replies plus actions. It never calls Linq; lib/brain/execute.ts
// carries out the actions for each channel.

import type { Store } from "../db";
import { terminateSandbox } from "../luxor";
import { haversineKm, MAX_KM, rankMatches, type Person } from "../matcher";
import { spin } from "../spots";
import type { Channel, LatLng, MatchRow, Purpose, User } from "../types";
import { config } from "../config";
import { geocode } from "../geo";
import { classify, normalize, type Intent } from "./intents";
import { cleanPitch, markReady, onboard } from "./onboarding";
import { firstName, T } from "./templates";
import { cardUrl } from "../card";
import { LOGIN_WORDS, loginUrl } from "../auth";
import { parseRole, roleNoun, roleOf, withRole } from "../roles";
import { attachClaim, CLAIM_TEXT, finishClaim } from "../prospects";

export type Action =
  | { type: "start_enrich"; userId: string }
  | { type: "propose_to_other"; matchId: string; toUserId: string; text: string }
  | { type: "notify"; toUserId: string; text: string }
  | { type: "create_group"; matchId: string }
  | { type: "post_spin"; chatId: string; text: string };

export type TurnInput = {
  channel: Channel;
  senderKey: string;
  text: string;
  /** Linq chat the message arrived in. */
  chatId?: string | null;
  isGroup?: boolean;
  messageId?: string | null;
};

export type TurnResult = {
  user: User | null;
  replies: string[];
  actions: Action[];
  /** True when this Linq message id was already handled. */
  duplicate: boolean;
  /** True when this turn created the user. */
  isNew: boolean;
  /** The stored inbound turn's id. */
  turnId: number | null;
};

export type TurnOptions = {
  /** Asked before a Luxor job starts; false means "ask for a one-line pitch instead". */
  enrichGate?: () => Promise<boolean>;
  now?: Date;
};

const STALE_ENRICH_MS = 5 * 60 * 1000;

export function toPerson(user: User): Person {
  return {
    id: user.id,
    kind: user.kind,
    purposes: user.purposes,
    pitch: user.pitch,
    enriched: user.enriched,
    lat: user.lat,
    lng: user.lng,
    embedding: user.embedding,
    personality: user.personality,
  };
}

function location(user: User | null): LatLng | null {
  return user && user.lat !== null && user.lng !== null ? { lat: user.lat, lng: user.lng } : null;
}

/**
 * The web tester matches only against demo profiles. If none sits within
 * 30 miles of the tester, set them down around the tester, so the tester
 * can always finish the task.
 */
export function anchorDemos(me: User, demos: User[]): User[] {
  const origin = location(me);
  const placed = demos.filter((demo) => location(demo));
  if (!origin || placed.length === 0) return demos;
  if (placed.some((demo) => haversineKm(origin, location(demo)!) <= MAX_KM)) return demos;
  // Nobody is in range, so set each one down on a spiral 2 to 12 km from the
  // tester. The demo pool spans many cities, so shifting the group as a whole
  // would still leave most of it out of range.
  return placed.map((demo, index) => {
    const km = 2 + 10 * Math.sqrt((index + 0.5) / placed.length);
    const theta = index * 2.399963;
    return {
      ...demo,
      lat: origin.lat + (km * Math.cos(theta)) / 111,
      lng: origin.lng + (km * Math.sin(theta)) / (111 * Math.max(0.2, Math.cos((origin.lat * Math.PI) / 180))),
    };
  });
}

const empty = (user: User | null, extra: Partial<TurnResult> = {}): TurnResult => ({
  user,
  replies: [],
  actions: [],
  duplicate: false,
  isNew: false,
  turnId: null,
  ...extra,
});

export async function handleTurn(store: Store, input: TurnInput, options: TurnOptions = {}): Promise<TurnResult> {
  const now = options.now ?? new Date();
  const text = input.text.replace(/\s+/g, " ").trim().slice(0, 1000);

  // Group chats: only `spin`, by keyword, to save budget.
  if (input.isGroup) {
    const user = await store.getUserBySender(input.senderKey);
    const turn = await store.insertTurn({
      user_id: user?.id ?? null,
      channel: input.channel,
      direction: "in",
      body: text,
      linq_chat_id: input.chatId ?? null,
      linq_message_id: input.messageId ?? null,
    });
    if (!turn) return empty(user, { duplicate: true });
    if (!/\bspin\b/i.test(text) || !input.chatId) return empty(user, { turnId: turn.id });
    const match = await store.matchByGroupChat(input.chatId);
    if (!match) return empty(user, { turnId: turn.id });
    const [a, b] = await Promise.all([store.getUser(match.user_a), store.getUser(match.user_b)]);
    const pick = await spin(store, location(a), location(b));
    return empty(user, { turnId: turn.id, replies: [pick ? T.spin(pick) : T.noSpots] });
  }

  let user = await store.getUserBySender(input.senderKey);
  let isNew = false;
  if (!user) {
    try {
      user = await store.createUser({ channel: input.channel, sender_key: input.senderKey });
      isNew = true;
    } catch {
      // created by a concurrent delivery of the same first message
      user = await store.getUserBySender(input.senderKey);
      if (!user) throw new Error("could not create user");
    }
  }
  const turn = await store.insertTurn({
    user_id: user.id,
    channel: input.channel,
    direction: "in",
    body: text,
    linq_chat_id: input.chatId ?? null,
    linq_message_id: input.messageId ?? null,
  });
  if (!turn) return empty(user, { duplicate: true });

  user = await store.updateUser(user.id, {
    last_inbound_at: now.toISOString(),
    ...(input.chatId && input.channel === "imessage" && user.linq_chat_id !== input.chatId ? { linq_chat_id: input.chatId } : {}),
  });

  const base = { duplicate: false, isNew, turnId: turn.id };
  const enrichGate = options.enrichGate ?? (async () => false);

  if (!text) return { ...base, user, replies: user.onboarding_step === "new" ? [T.welcome] : [], actions: [] };

  // "START <code>" from an invite email: claims that pin. It is a START all the same.
  const claim = CLAIM_TEXT.exec(text);
  if (claim && input.channel === "imessage" && (await attachClaim(store, user, claim[1])) && user.onboarding_step === "ready") {
    const offer = await finishClaim(store, user);
    return { ...base, user, replies: [offer ?? T.claimedReady], actions: [] };
  }

  // A restart word always re-sends the welcome for people who are not onboarded yet.
  if ((/^start$/i.test(text) || claim) && user.onboarding_step !== "ready") {
    if (user.onboarding_step === "enriching") return { ...base, user, replies: [T.stillReading], actions: [] };
    user = await store.updateUser(user.id, { onboarding_step: "asked_kind" });
    return { ...base, user, replies: [T.welcome], actions: [] };
  }

  // "login": a one-time sign-in link for the site (lib/auth.ts). Texting from
  // the phone is the proof of who they are. Never the first message of a chat
  // (Linq refuses a URL there), so a brand-new number gets the welcome instead.
  if (LOGIN_WORDS.test(text) && user.onboarding_step !== "new") {
    const url = loginUrl(user.id, now);
    return { ...base, user, replies: [url ? T.login(url) : T.loginOff], actions: [] };
  }

  if (user.onboarding_step === "enriching") {
    return { ...base, ...(await whileEnriching(store, user, now)) };
  }

  if (user.onboarding_step !== "ready") {
    const step = await onboard(store, user, text, enrichGate);
    return { ...base, ...step };
  }

  // "my card": a private link to the personality card (lib/card.ts).
  if (/^(my )?(moka )?(card|profile|vibe card)[.!?]*$/i.test(text)) {
    return { ...base, user, replies: [T.card(cardUrl(user.id))], actions: [] };
  }

  // "vibe check" / "personality test": take or retake it without redoing onboarding.
  if (/^(vibe( ?check)?|personality( test)?|retake( the)?( vibe check| test)?)[.!?]*$/i.test(text)) {
    user = await store.updateUser(user.id, { onboarding_step: "asked_vibe" });
    return { ...base, user, replies: [T.vibeCheckAgain], actions: [] };
  }

  const intent = await classify(text);
  const outcome = await respond(store, user, intent, text);
  return { ...base, user: outcome.user ?? user, replies: outcome.replies, actions: outcome.actions };
}

/** The user texts while their site is being read. Past 5 minutes the run is given up. */
async function whileEnriching(store: Store, user: User, now: Date) {
  const run = await store.latestRunFor(user.id, "enrich");
  const stale = !run || run.status === "failed" || run.status === "done" || now.getTime() - new Date(run.started_at).getTime() > STALE_ENRICH_MS;
  if (!stale) return { user, replies: [T.stillReading], actions: [] as Action[] };
  if (run && (run.status === "running" || run.status === "starting")) {
    await store.updateRun(run.id, { status: "failed", error: "timed out after 5 minutes", finished_at: now.toISOString() });
    await terminateSandbox(run.sandbox_id);
  }
  const next = await store.updateUser(user.id, { onboarding_step: "asked_oneliner" });
  return { user: next, replies: [run?.status === "failed" ? T.enrichFailed : T.enrichTimedOut], actions: [] as Action[] };
}

type Outcome = { user?: User; replies: string[]; actions: Action[] };
const say = (...replies: string[]): Outcome => ({ replies, actions: [] });

/** The match this user has to answer: proposed to them as A, or mirrored to them as B. */
function awaiting(matches: MatchRow[], userId: string): MatchRow | null {
  return (
    matches.find(
      (match) => (match.status === "proposed" && match.user_a === userId) || (match.status === "a_yes" && match.user_b === userId),
    ) ?? null
  );
}

async function respond(store: Store, user: User, intent: Intent, text: string): Promise<Outcome> {
  switch (intent.intent) {
    case "find_match":
      return findMatch(store, user, intent.purpose, wanted(intent.wantKind, intent.wantRole ?? null));
    case "answer_yes":
      return answer(store, user, true);
    case "answer_no":
      return answer(store, user, false);
    case "spin":
      return spinFor(store, user);
    case "invite":
      return say(T.invite(config.linqFromNumber ?? null));
    case "update_profile":
      return updateProfile(store, user, intent.field, intent.value);
    case "help":
      return say(T.help);
    default: {
      // A bare yes/no-ish reply while something is pending is still an answer.
      const pending = awaiting(await store.openMatchesFor(user.id), user.id);
      if (pending && /^(sure thing|why not|i'?d love (that|to)|count me in)/.test(normalize(text))) return answer(store, user, true);
      return say(T.smalltalk);
    }
  }
}

type Want = ((candidate: User) => boolean) | null;

/** "a founder", "a designer": who the person asked to meet, as a filter over candidates. */
function wanted(kind: User["kind"], role: string | null): Want {
  if (kind) return (candidate) => candidate.kind === kind;
  if (role) return (candidate) => roleOf(candidate) === role;
  return null;
}

async function findMatch(store: Store, me: User, purpose: Purpose | null, want: Want): Promise<Outcome> {
  // In without a place (they skipped it): ask now, and the answer lands in the place step.
  if (me.lat === null || me.lng === null) {
    return { user: await store.updateUser(me.id, { onboarding_step: "asked_pitch" }), ...say(T.needPlace) };
  }
  const open = await store.openMatchesFor(me.id);
  const pending = awaiting(open, me.id);
  if (pending && pending.user_a === me.id) {
    // An unanswered offer only this person has seen: a new ask replaces it.
    await store.updateMatch(pending.id, { status: "expired" });
  } else if (pending) {
    // Someone is waiting on their answer: re-send it instead of starting another.
    const other = await store.getUser(pending.user_a);
    return say(T.mirror(firstName(other?.display_name), roleNoun(other), pending.rationale_b));
  }
  if (open.some((match) => match.status === "a_yes" && match.user_a === me.id)) return say(T.stillWaiting);

  const proposal = await proposeBest(store, me, purpose, want);
  return say(proposal ?? T.nobodyNear);
}

/**
 * Finds the best person near `me`, stores a proposed match with `me` as A
 * and returns the question for `me`, or null when nobody fits. Nobody is
 * texted here: the other person hears about it only once `me` says yes.
 * Real people who already have an intro waiting on their answer are skipped,
 * so nobody gets two at once.
 */
async function proposeBest(store: Store, me: User, purpose: Purpose | null, want: Want): Promise<string | null> {
  const chosen: Purpose = purpose ?? me.purposes[0] ?? "coffee";
  const demo = me.channel === "web";
  let candidates = await store.findCandidates(me, { demo, maxKm: MAX_KM, limit: demo ? 40 : 20 });
  if (demo) candidates = anchorDemos(me, candidates);
  if (want) {
    const filtered = candidates.filter(want);
    if (filtered.length > 0) candidates = filtered;
  }
  const ranked = await rankMatches(toPerson(me), candidates.map(toPerson), chosen);
  for (const top of ranked) {
    const them = candidates.find((candidate) => candidate.id === top.candidateId)!;
    if (!them.is_demo && awaiting(await store.openMatchesFor(them.id), them.id)) continue;
    await store.createMatch({
      user_a: me.id,
      user_b: them.id,
      purpose: chosen,
      score: top.score,
      rationale_a: top.rationaleForMe,
      rationale_b: top.rationaleForThem,
      opener: top.opener,
    });
    return T.propose(firstName(them.display_name), roleNoun(them), top.rationaleForMe);
  }
  return null;
}

/**
 * The last onboarding message: what Moka understood, plus a first intro
 * straight away when someone fits, so nobody has to know to ask. People
 * who joined earlier are in the pool, so a newcomer is offered them, and
 * they get texted once the newcomer says yes.
 */
export async function readyMessage(store: Store, user: User, pitch: string): Promise<string> {
  // Hiring is always across the aisle; coffee and cofounder search can go either way.
  if (user.lat === null || user.lng === null) return T.readyNoPlace(user.kind, pitch);
  // Came from an invite email: the person who invited them is the first intro.
  const invited = await finishClaim(store, user).catch((error) => {
    console.error("[brain] claim failed:", error instanceof Error ? error.message : error);
    return null;
  });
  if (invited) return T.readyWithMatch(user.kind, pitch, invited);
  // Hiring is always across the aisle; coffee and cofounder search can go either way.
  const want: Want = !user.purposes.includes("hiring")
    ? null
    : user.kind === "founder"
      ? (candidate) => candidate.kind !== "founder"
      : (candidate) => candidate.kind === "founder";
  const proposal = await proposeBest(store, user, null, want).catch((error) => {
    console.error("[brain] match on join failed:", error instanceof Error ? error.message : error);
    return null;
  });
  return proposal ? T.readyWithMatch(user.kind, pitch, proposal) : T.readyNoMatch(user.kind, pitch);
}

async function answer(store: Store, me: User, yes: boolean): Promise<Outcome> {
  const match = awaiting(await store.openMatchesFor(me.id), me.id);
  if (!match) return say(T.nothingPending);
  const isA = match.user_a === me.id;

  if (!yes) {
    await store.updateMatch(match.id, { status: "declined" });
    if (isA) return say(T.declinedOk);
    return { replies: [T.noWorries], actions: [{ type: "notify", toUserId: match.user_a, text: T.theyDeclined }] };
  }

  if (isA) {
    const other = await store.getUser(match.user_b);
    if (!other) return say(T.nothingPending);
    if (other.is_demo) {
      // Demo profiles always say yes, so the browser tester completes the task.
      await store.updateMatch(match.id, { status: "b_yes" });
      return { replies: [T.demoSaidYes], actions: [{ type: "create_group", matchId: match.id }] };
    }
    await store.updateMatch(match.id, { status: "a_yes" });
    return {
      replies: [T.askedThem],
      actions: [
        {
          type: "propose_to_other",
          matchId: match.id,
          toUserId: other.id,
          text: T.mirror(firstName(me.display_name), roleNoun(me), match.rationale_b),
        },
      ],
    };
  }

  await store.updateMatch(match.id, { status: "b_yes" });
  return {
    replies: [],
    actions: [
      { type: "notify", toUserId: match.user_a, text: T.bothYes },
      { type: "create_group", matchId: match.id },
    ],
  };
}

async function spinFor(store: Store, me: User): Promise<Outcome> {
  const match = await store.groupedMatchFor(me.id);
  if (!match) return say(T.noGroup);
  const other = await store.getUser(match.user_a === me.id ? match.user_b : match.user_a);
  // Demo profiles are re-anchored per tester, so spin around the tester.
  const pick = await spin(store, location(me), other?.is_demo ? null : location(other));
  const text = pick ? T.spin(pick) : T.noSpots;
  if (match.linq_group_chat_id && !match.linq_group_chat_id.startsWith("sim:") && me.channel === "imessage") {
    return { replies: [], actions: [{ type: "post_spin", chatId: match.linq_group_chat_id, text }] };
  }
  return say(text);
}

async function updateProfile(
  store: Store,
  me: User,
  field: "url" | "city" | "pitch" | "name" | "kind",
  value: string,
): Promise<Outcome> {
  switch (field) {
    case "name":
      return { user: await store.updateUser(me.id, { display_name: value.slice(0, 30) }), ...say(T.updated) };
    case "url":
      return { user: await store.updateUser(me.id, { url: value }), ...say(T.updated) };
    case "kind": {
      const parsed = parseRole(value);
      if (!parsed) return say(T.smalltalk);
      return { user: await markReady(store, me, { kind: parsed.kind, enriched: withRole(me.enriched, parsed.role) }), ...say(T.updated) };
    }
    case "pitch":
      return { user: await markReady(store, me, { pitch: cleanPitch(value) }), ...say(T.updated) };
    case "city": {
      const geo = await geocode(store, value);
      if (!geo) return say(T.placeNotFound(value));
      return { user: await store.updateUser(me.id, { lat: geo.lat, lng: geo.lng, city: geo.city ?? value }), ...say(T.updated) };
    }
  }
}
