// Storage. One `Store` interface, two implementations: Supabase for real
// deployments and an in-memory store (seeded with the 8 demo fixtures) for
// local work and tests. `getStore()` picks one from the env.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { config, supabaseConfigured } from "./config";
import { demoPool, poolSenderKey } from "./matcher/demoPool";
import { FIXTURES } from "./matcher/fixtures";
import { localMemberCount, localMembers } from "./localMembers";
import { cosine, haversineKm } from "./matcher";
import type { Channel, Invite, LuxorRun, MatchRow, MatchStatus, Prospect, ProspectStatus, Spot, Startup, Turn, User } from "./types";

export type NewUser = Pick<User, "channel" | "sender_key"> & Partial<Omit<User, "id" | "created_at" | "sender_hash">>;
export type UserPatch = Partial<Omit<User, "id" | "created_at" | "sender_key" | "sender_hash">>;
export type NewMatch = Omit<MatchRow, "id" | "created_at" | "status" | "linq_group_chat_id" | "poll_closes_at"> & {
  status?: MatchStatus;
};
export type MatchPatch = Partial<Pick<MatchRow, "status" | "linq_group_chat_id" | "poll_closes_at">>;
export type NewTurn = Omit<Turn, "id" | "created_at">;
export type NewRun = Pick<LuxorRun, "kind" | "user_id" | "input">;
export type RunPatch = Partial<Omit<LuxorRun, "id" | "kind" | "started_at">>;
export type Geo = { lat: number; lng: number; city: string | null };
/**
 * One pin. Only ever "founder" or "engineer": the map never says whether
 * someone has joined, so people who have not are not exposed (see
 * supabase/migrations/0004_prospects.sql). ~1 km precision.
 */
export type MapPoint = { id: string; lat: number; lng: number; kind: "founder" | "engineer" };
export type NewProspect = Pick<Prospect, "user_id" | "slug" | "company" | "website">;
export type ProspectPatch = Partial<Omit<Prospect, "user_id" | "slug">>;
/** Pins that can still be invited. */
export const OPEN_PROSPECT: ProspectStatus[] = ["new", "emailing", "emailed"];

/**
 * Everyone who texted Moka, whatever their profile still lacks. `members`
 * counts all of them; the other numbers say why some are not on the map.
 * Demo profiles and browser-tester sessions are counted apart.
 */
export type MemberStats = {
  /** Real people who texted the line and got past the welcome. */
  members: number;
  /** Of those, still part-way through onboarding. */
  settingUp: number;
  /** Of those, finished but without a place yet. */
  noPlace: number;
  /** Of those, finished without a site (a site is optional). */
  noSite: number;
  /** Of those, finished and on the map. */
  onMap: number;
  /** Browser-tester sessions that got past the welcome. */
  browser: number;
};

export interface Store {
  readonly kind: "supabase" | "memory";

  getUser(id: string): Promise<User | null>;
  getUserBySender(senderKey: string): Promise<User | null>;
  createUser(input: NewUser): Promise<User>;
  updateUser(id: string, patch: UserPatch): Promise<User>;
  /** Ready, opted-in people other than me that I have never been matched with. */
  findCandidates(me: User, options: { demo: boolean; maxKm: number; limit: number }): Promise<User[]>;
  /** Names of every user, for redaction. */
  knownNames(): Promise<string[]>;
  mapPoints(): Promise<MapPoint[]>;
  memberStats(): Promise<MemberStats>;

  createMatch(input: NewMatch): Promise<MatchRow>;
  getMatch(id: string): Promise<MatchRow | null>;
  updateMatch(id: string, patch: MatchPatch): Promise<MatchRow>;
  /** Matches in `proposed` or `a_yes` that involve the user, newest first. */
  openMatchesFor(userId: string): Promise<MatchRow[]>;
  /** The newest `grouped` match that involves the user. */
  groupedMatchFor(userId: string): Promise<MatchRow | null>;
  matchByGroupChat(chatId: string): Promise<MatchRow | null>;
  /** `proposed` or `a_yes` matches created before the cutoff. */
  staleMatches(before: Date): Promise<MatchRow[]>;
  /** `grouped` matches whose poll closed before the cutoff. */
  groupsToClose(pollClosedBefore: Date): Promise<MatchRow[]>;

  /** Returns null when the Linq message id was already stored (webhook dedupe). */
  insertTurn(turn: NewTurn): Promise<Turn | null>;
  recentTurns(limit: number): Promise<Turn[]>;
  outboundAfter(userId: string, afterId: number): Promise<Turn[]>;

  createRun(input: NewRun): Promise<LuxorRun>;
  updateRun(id: string, patch: RunPatch): Promise<LuxorRun>;
  getRun(id: string): Promise<LuxorRun | null>;
  recentRuns(limit: number): Promise<LuxorRun[]>;
  latestRunFor(userId: string, kind: LuxorRun["kind"]): Promise<LuxorRun | null>;
  /** Runs still `starting` or `running` that began before the cutoff. */
  staleRuns(before: Date): Promise<LuxorRun[]>;

  spotsNear(lat: number, lng: number, radiusM: number, freshAfter: Date): Promise<Spot[]>;
  upsertSpots(spots: Spot[]): Promise<void>;

  budgetTotals(): Promise<{ sentToday: number; sentTotal: number }>;
  /** Takes one message from the budget unless `limit` is already reached. */
  reserveSend(mode: "total" | "daily", limit: number): Promise<boolean>;
  /** Counts one hit for `key` in the window and returns the new count. */
  rateLimitHit(key: string, windowStart: Date): Promise<number>;

  /** Adds a prospect, or updates its company and site; never touches its status. */
  upsertProspect(input: NewProspect): Promise<void>;
  getProspect(userId: string): Promise<Prospect | null>;
  getProspectByCode(code: string): Promise<Prospect | null>;
  /** The prospect someone texted the code of and has not finished claiming. */
  prospectClaimedBy(userId: string): Promise<Prospect | null>;
  /** Applies the patch only when the status is one of `from`; false when it was not. One atomic update. */
  moveProspect(userId: string, from: ProspectStatus[], patch: ProspectPatch): Promise<boolean>;

  /** False when this inviter already invited this target. */
  addInvite(inviter: string, target: string): Promise<boolean>;
  /** Waiting invites, oldest first: for one target, or all of them. */
  waitingInvites(target?: string): Promise<Invite[]>;
  updateInvite(id: string, patch: Partial<Pick<Invite, "status" | "target">>): Promise<void>;

  getGeocache(query: string): Promise<Geo | "miss" | null>;
  setGeocache(query: string, value: Geo | null): Promise<void>;

  upsertStartups(startups: Startup[]): Promise<void>;
  listStartups(limit: number): Promise<Startup[]>;
}

/** HMAC of a sender key, so raw phone numbers never need to leave the users table. */
export function hashSender(senderKey: string): string {
  const secret = config.msHashSecret;
  return secret
    ? createHmac("sha256", secret).update(senderKey).digest("hex")
    : createHash("sha256").update(`moka:${senderKey}`).digest("hex");
}

function nowIso(): string {
  return new Date().toISOString();
}

function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/** ~1 km: two decimals of a degree. */
export function coarse(value: number): number {
  return Math.round(value * 100) / 100;
}

function isOpenFor(match: MatchRow, userId: string): boolean {
  return (match.status === "proposed" || match.status === "a_yes") && (match.user_a === userId || match.user_b === userId);
}

// ---------------------------------------------------------------- memory

type MemoryState = {
  users: Map<string, User>;
  matches: Map<string, MatchRow>;
  turns: Turn[];
  turnSeq: number;
  runs: Map<string, LuxorRun>;
  spots: Map<string, Spot & { fetched_at: string }>;
  budget: Map<string, number>;
  rates: Map<string, number>;
  geocache: Map<string, Geo | null>;
  startups: Map<string, Startup>;
  prospects: Map<string, Prospect>;
  invites: Map<string, Invite>;
};

function demoUsers(): User[] {
  const keyed = [
    ...FIXTURES.map((fixture) => ({ fixture, key: `demo:${fixture.name.toLowerCase()}` })),
    ...demoPool().map((fixture, index) => ({ fixture, key: poolSenderKey(index) })),
  ];
  return keyed.map(({ fixture, key }) => ({
    id: fixture.id,
    channel: "imessage" as Channel,
    sender_key: key,
    sender_hash: hashSender(key),
    display_name: fixture.name,
    kind: fixture.kind,
    purposes: fixture.purposes,
    pitch: fixture.pitch,
    url: null,
    enriched: fixture.enriched,
    personality: fixture.personality ?? null,
    city: fixture.city,
    lat: fixture.lat,
    lng: fixture.lng,
    onboarding_step: "ready",
    embedding: fixture.embedding,
    opted_in_at: nowIso(),
    last_inbound_at: null,
    linq_chat_id: null,
    is_demo: true,
    created_at: nowIso(),
  }));
}

/**
 * Made-up ordinary members for local testing, with the chats that signed
 * them up (lib/localMembers.ts). Empty unless MOKA_LOCAL_MEMBERS is set on a dev server.
 */
function localData(): { users: User[]; turns: Turn[] } {
  const users: User[] = [];
  const lines: Array<Omit<Turn, "id">> = [];
  for (const { chat, ready_at, ...member } of localMembers(localMemberCount())) {
    const id = randomUUID();
    users.push({
      ...member,
      id,
      channel: "imessage",
      sender_hash: hashSender(member.sender_key),
      url: null,
      onboarding_step: "ready",
      opted_in_at: ready_at,
      linq_chat_id: null,
      is_demo: false,
    });
    for (const line of chat) {
      lines.push({ user_id: id, channel: "imessage", direction: line.direction, body: line.body, linq_chat_id: null, linq_message_id: null, created_at: line.at });
    }
  }
  // Turn ids follow the clock, as they would have had the chats happened live.
  lines.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { users, turns: lines.map((line, index) => ({ ...line, id: index + 1 })) };
}

function freshMemoryState(): MemoryState {
  const local = localData();
  return {
    users: new Map([...demoUsers(), ...local.users].map((user) => [user.id, user])),
    matches: new Map(),
    turns: local.turns,
    turnSeq: local.turns.length,
    runs: new Map(),
    spots: new Map(),
    budget: new Map(),
    rates: new Map(),
    geocache: new Map(),
    startups: new Map(),
    prospects: new Map(),
    invites: new Map(),
  };
}

const clone = <T>(value: T): T => structuredClone(value);

export class MemoryStore implements Store {
  readonly kind = "memory" as const;
  constructor(private state: MemoryState = freshMemoryState()) {}

  async getUser(id: string) {
    const user = this.state.users.get(id);
    return user ? clone(user) : null;
  }
  async getUserBySender(senderKey: string) {
    for (const user of this.state.users.values()) if (user.sender_key === senderKey) return clone(user);
    return null;
  }
  async createUser(input: NewUser) {
    if (await this.getUserBySender(input.sender_key)) throw new Error("duplicate sender_key");
    const user: User = {
      id: randomUUID(),
      sender_hash: hashSender(input.sender_key),
      display_name: null,
      kind: null,
      purposes: [],
      pitch: null,
      url: null,
      enriched: null,
      personality: null,
      city: null,
      lat: null,
      lng: null,
      onboarding_step: "new",
      embedding: null,
      opted_in_at: null,
      last_inbound_at: null,
      linq_chat_id: null,
      is_demo: false,
      created_at: nowIso(),
      ...input,
    };
    this.state.users.set(user.id, user);
    return clone(user);
  }
  async updateUser(id: string, patch: UserPatch) {
    const user = this.state.users.get(id);
    if (!user) throw new Error(`no user ${id}`);
    Object.assign(user, clone(patch));
    return clone(user);
  }
  async findCandidates(me: User, options: { demo: boolean; maxKm: number; limit: number }) {
    const matched = new Set<string>();
    for (const match of this.state.matches.values()) {
      if (match.user_a === me.id) matched.add(match.user_b);
      if (match.user_b === me.id) matched.add(match.user_a);
    }
    return [...this.state.users.values()]
      .filter((user) => {
        if (user.id === me.id || matched.has(user.id)) return false;
        if (user.onboarding_step !== "ready" || !user.opted_in_at || user.is_demo !== options.demo) return false;
        if (options.demo) return true;
        if (user.channel !== "imessage" || user.lat === null || user.lng === null || me.lat === null || me.lng === null) return false;
        return haversineKm({ lat: me.lat, lng: me.lng }, { lat: user.lat, lng: user.lng }) <= options.maxKm;
      })
      .sort((a, b) => {
        // Demo profiles span many cities: nearest first, as in match_candidates.
        if (options.demo && me.lat !== null && me.lng !== null && a.lat !== null && a.lng !== null && b.lat !== null && b.lng !== null) {
          const origin = { lat: me.lat, lng: me.lng };
          const gap = haversineKm(origin, { lat: a.lat, lng: a.lng }) - haversineKm(origin, { lat: b.lat, lng: b.lng });
          if (gap !== 0) return gap;
        }
        return cosine(me.embedding, b.embedding) - cosine(me.embedding, a.embedding);
      })
      .slice(0, options.limit)
      .map(clone);
  }
  async knownNames() {
    return [...this.state.users.values()].map((user) => user.display_name).filter((name): name is string => Boolean(name));
  }
  async memberStats() {
    const stats: MemberStats = { members: 0, settingUp: 0, noPlace: 0, noSite: 0, onMap: 0, browser: 0 };
    for (const user of this.state.users.values()) {
      if (user.is_demo || user.onboarding_step === "new") continue;
      if (user.channel === "web") {
        stats.browser++;
        continue;
      }
      stats.members++;
      if (!user.opted_in_at) {
        stats.settingUp++;
        continue;
      }
      if (!user.url) stats.noSite++;
      if (user.lat === null || user.lng === null) stats.noPlace++;
      else stats.onMap++;
    }
    return stats;
  }
  async mapPoints() {
    // Same rules as map_points() in 0004_prospects.sql.
    const points: Array<MapPoint & { demo: boolean; at: string }> = [];
    for (const user of this.state.users.values()) {
      if (user.lat === null || user.lng === null || !user.opted_in_at || user.channel !== "imessage") continue;
      if (user.is_demo) {
        const prospect = this.state.prospects.get(user.id);
        if (!prospect || !OPEN_PROSPECT.includes(prospect.status)) continue;
      } else if (user.kind !== "founder" && user.kind !== "engineer") continue;
      points.push({
        id: user.id,
        lat: coarse(user.lat),
        lng: coarse(user.lng),
        kind: user.is_demo ? "founder" : (user.kind as MapPoint["kind"]),
        demo: user.is_demo,
        at: user.created_at,
      });
    }
    points.sort((a, b) => Number(a.demo) - Number(b.demo) || b.at.localeCompare(a.at));
    return points.slice(0, 3000).map(({ id, lat, lng, kind }) => ({ id, lat, lng, kind }));
  }

  async createMatch(input: NewMatch) {
    const match: MatchRow = {
      id: randomUUID(),
      status: "proposed",
      linq_group_chat_id: null,
      poll_closes_at: null,
      created_at: nowIso(),
      ...input,
    };
    this.state.matches.set(match.id, match);
    return clone(match);
  }
  async getMatch(id: string) {
    const match = this.state.matches.get(id);
    return match ? clone(match) : null;
  }
  async updateMatch(id: string, patch: MatchPatch) {
    const match = this.state.matches.get(id);
    if (!match) throw new Error(`no match ${id}`);
    Object.assign(match, patch);
    return clone(match);
  }
  private sortedMatches() {
    return [...this.state.matches.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async openMatchesFor(userId: string) {
    return this.sortedMatches().filter((match) => isOpenFor(match, userId)).map(clone);
  }
  async groupedMatchFor(userId: string) {
    const match = this.sortedMatches().find(
      (row) => row.status === "grouped" && (row.user_a === userId || row.user_b === userId),
    );
    return match ? clone(match) : null;
  }
  async matchByGroupChat(chatId: string) {
    const match = this.sortedMatches().find((row) => row.linq_group_chat_id === chatId);
    return match ? clone(match) : null;
  }
  async staleMatches(before: Date) {
    return this.sortedMatches()
      .filter((match) => (match.status === "proposed" || match.status === "a_yes") && new Date(match.created_at) < before)
      .map(clone);
  }
  async groupsToClose(pollClosedBefore: Date) {
    return this.sortedMatches()
      .filter((match) => match.status === "grouped" && match.poll_closes_at && new Date(match.poll_closes_at) < pollClosedBefore)
      .map(clone);
  }

  async insertTurn(turn: NewTurn) {
    if (turn.linq_message_id && this.state.turns.some((row) => row.linq_message_id === turn.linq_message_id)) return null;
    const row: Turn = { ...turn, id: ++this.state.turnSeq, created_at: nowIso() };
    this.state.turns.push(row);
    return clone(row);
  }
  async recentTurns(limit: number) {
    return this.state.turns.slice(-limit).reverse().map(clone);
  }
  async outboundAfter(userId: string, afterId: number) {
    return this.state.turns.filter((turn) => turn.user_id === userId && turn.direction === "out" && turn.id > afterId).map(clone);
  }

  async createRun(input: NewRun) {
    const run: LuxorRun = {
      id: randomUUID(),
      output: null,
      sandbox_id: null,
      status: "starting",
      error: null,
      started_at: nowIso(),
      finished_at: null,
      duration_ms: null,
      ...input,
    };
    this.state.runs.set(run.id, run);
    return clone(run);
  }
  async updateRun(id: string, patch: RunPatch) {
    const run = this.state.runs.get(id);
    if (!run) throw new Error(`no run ${id}`);
    Object.assign(run, clone(patch));
    return clone(run);
  }
  async getRun(id: string) {
    const run = this.state.runs.get(id);
    return run ? clone(run) : null;
  }
  private sortedRuns() {
    return [...this.state.runs.values()].sort((a, b) => b.started_at.localeCompare(a.started_at));
  }
  async recentRuns(limit: number) {
    return this.sortedRuns().slice(0, limit).map(clone);
  }
  async latestRunFor(userId: string, kind: LuxorRun["kind"]) {
    const run = this.sortedRuns().find((row) => row.user_id === userId && row.kind === kind);
    return run ? clone(run) : null;
  }
  async staleRuns(before: Date) {
    return this.sortedRuns()
      .filter((run) => (run.status === "starting" || run.status === "running") && new Date(run.started_at) < before)
      .map(clone);
  }

  async spotsNear(lat: number, lng: number, radiusM: number, freshAfter: Date) {
    return [...this.state.spots.values()]
      .filter((spot) => new Date(spot.fetched_at) >= freshAfter && haversineKm({ lat, lng }, spot) * 1000 <= radiusM)
      .map((row) => ({ osm_id: row.osm_id, name: row.name, kind: row.kind, lat: row.lat, lng: row.lng }));
  }
  async upsertSpots(spots: Spot[]) {
    for (const spot of spots) this.state.spots.set(spot.osm_id, { ...spot, fetched_at: nowIso() });
  }

  async budgetTotals() {
    let sentTotal = 0;
    for (const sent of this.state.budget.values()) sentTotal += sent;
    return { sentToday: this.state.budget.get(utcDay()) ?? 0, sentTotal };
  }
  async reserveSend(mode: "total" | "daily", limit: number) {
    const totals = await this.budgetTotals();
    const used = mode === "daily" ? totals.sentToday : totals.sentTotal;
    if (used >= limit) return false;
    this.state.budget.set(utcDay(), (this.state.budget.get(utcDay()) ?? 0) + 1);
    return true;
  }
  async rateLimitHit(key: string, windowStart: Date) {
    const id = `${key}@${windowStart.toISOString()}`;
    const count = (this.state.rates.get(id) ?? 0) + 1;
    this.state.rates.set(id, count);
    return count;
  }

  async upsertProspect(input: NewProspect) {
    const existing = this.state.prospects.get(input.user_id);
    if (existing) Object.assign(existing, { company: input.company, website: input.website });
    else
      this.state.prospects.set(input.user_id, {
        ...input,
        contact_email: null,
        status: "new",
        claim_code: null,
        emailed_at: null,
        claimed_by: null,
      });
  }
  async getProspect(userId: string) {
    const prospect = this.state.prospects.get(userId);
    return prospect ? clone(prospect) : null;
  }
  async getProspectByCode(code: string) {
    for (const prospect of this.state.prospects.values()) if (prospect.claim_code === code) return clone(prospect);
    return null;
  }
  async prospectClaimedBy(userId: string) {
    for (const prospect of this.state.prospects.values()) {
      if (prospect.claimed_by === userId && prospect.status === "emailed") return clone(prospect);
    }
    return null;
  }
  async moveProspect(userId: string, from: ProspectStatus[], patch: ProspectPatch) {
    const prospect = this.state.prospects.get(userId);
    if (!prospect || !from.includes(prospect.status)) return false;
    Object.assign(prospect, clone(patch));
    return true;
  }

  async addInvite(inviter: string, target: string) {
    for (const invite of this.state.invites.values()) if (invite.inviter === inviter && invite.target === target) return false;
    const invite: Invite = { id: randomUUID(), inviter, target, status: "waiting", created_at: nowIso() };
    this.state.invites.set(invite.id, invite);
    return true;
  }
  async waitingInvites(target?: string) {
    return [...this.state.invites.values()]
      .filter((invite) => invite.status === "waiting" && (target === undefined || invite.target === target))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(clone);
  }
  async updateInvite(id: string, patch: Partial<Pick<Invite, "status" | "target">>) {
    const invite = this.state.invites.get(id);
    if (invite) Object.assign(invite, patch);
  }

  async getGeocache(query: string) {
    if (!this.state.geocache.has(query)) return null;
    return this.state.geocache.get(query) ?? "miss";
  }
  async setGeocache(query: string, value: Geo | null) {
    this.state.geocache.set(query, value);
  }

  async upsertStartups(startups: Startup[]) {
    for (const startup of startups) this.state.startups.set(startup.url, clone(startup));
  }
  async listStartups(limit: number) {
    return [...this.state.startups.values()].slice(0, limit).map(clone);
  }
}

// -------------------------------------------------------------- supabase

const USER_COLUMNS =
  "id,channel,sender_key,sender_hash,display_name,kind,purposes,pitch,url,enriched,personality,city,lat,lng,onboarding_step,embedding,opted_in_at,last_inbound_at,linq_chat_id,is_demo,created_at";

type Row = Record<string, unknown>;

const PROSPECT_COLUMNS = "user_id,slug,company,website,contact_email,status,claim_code,emailed_at,claimed_by";

/** pgvector comes back through PostgREST as the string "[1,2,...]". */
function parseEmbedding(value: unknown): number[] | null {
  if (Array.isArray(value)) return value as number[];
  if (typeof value !== "string" || !value.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

function toUser(row: Row): User {
  return { ...(row as unknown as User), purposes: (row.purposes as User["purposes"]) ?? [], embedding: parseEmbedding(row.embedding) };
}

/** Writes embeddings as the pgvector text form. */
function userWrite(patch: UserPatch | NewUser): Row {
  const row: Row = { ...patch };
  if ("embedding" in patch) row.embedding = patch.embedding ? `[${patch.embedding.join(",")}]` : null;
  return row;
}

function check<T>(result: { data: T | null; error: { message: string; code?: string } | null }, what: string): T {
  if (result.error) throw new Error(`[db] ${what}: ${result.error.message}`);
  return result.data as T;
}

export class SupabaseStore implements Store {
  readonly kind = "supabase" as const;
  constructor(private db: SupabaseClient) {}

  async getUser(id: string) {
    const data = check(await this.db.from("users").select(USER_COLUMNS).eq("id", id).maybeSingle(), "getUser");
    return data ? toUser(data as unknown as Row) : null;
  }
  async getUserBySender(senderKey: string) {
    const data = check(
      await this.db.from("users").select(USER_COLUMNS).eq("sender_key", senderKey).maybeSingle(),
      "getUserBySender",
    );
    return data ? toUser(data as unknown as Row) : null;
  }
  async createUser(input: NewUser) {
    const data = check(
      await this.db
        .from("users")
        .insert({ ...userWrite(input), sender_hash: hashSender(input.sender_key) })
        .select(USER_COLUMNS)
        .single(),
      "createUser",
    );
    return toUser(data as unknown as Row);
  }
  async updateUser(id: string, patch: UserPatch) {
    const data = check(
      await this.db.from("users").update(userWrite(patch)).eq("id", id).select(USER_COLUMNS).single(),
      "updateUser",
    );
    return toUser(data as unknown as Row);
  }
  async findCandidates(me: User, options: { demo: boolean; maxKm: number; limit: number }) {
    const data = check(
      await this.db.rpc("match_candidates", {
        p_me: me.id,
        p_demo: options.demo,
        p_max_km: options.maxKm,
        p_limit: options.limit,
      }),
      "findCandidates",
    );
    return ((data as Row[]) ?? []).map(toUser);
  }
  async knownNames() {
    const data = check(
      await this.db.from("users").select("display_name").not("display_name", "is", null).limit(1000),
      "knownNames",
    );
    return ((data as Row[]) ?? []).map((row) => String(row.display_name));
  }
  async memberStats() {
    // One count per line; `head` asks Postgres for the number only, no rows.
    const count = async (what: string, filter: (query: any) => any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const base = this.db.from("users").select("id", { count: "exact", head: true }).eq("is_demo", false).neq("onboarding_step", "new");
      const result = await filter(base);
      if (result.error) throw new Error(`[db] memberStats ${what}: ${result.error.message}`);
      return Number(result.count ?? 0);
    };
    const [members, settingUp, noPlace, noSite, browser] = await Promise.all([
      count("members", (q) => q.eq("channel", "imessage")),
      count("settingUp", (q) => q.eq("channel", "imessage").is("opted_in_at", null)),
      count("noPlace", (q) => q.eq("channel", "imessage").not("opted_in_at", "is", null).is("lat", null)),
      count("noSite", (q) => q.eq("channel", "imessage").not("opted_in_at", "is", null).is("url", null)),
      count("browser", (q) => q.eq("channel", "web")),
    ]);
    return { members, settingUp, noPlace, noSite, onMap: members - settingUp - noPlace, browser };
  }
  async mapPoints() {
    const rows = check(await this.db.rpc("map_points"), "mapPoints") as Row[];
    return (rows ?? []).map((row) => ({
      id: String(row.id),
      lat: Number(row.lat),
      lng: Number(row.lng),
      kind: (row.kind === "engineer" ? "engineer" : "founder") as MapPoint["kind"],
    }));
  }

  async createMatch(input: NewMatch) {
    return check(await this.db.from("matches").insert(input).select("*").single(), "createMatch") as MatchRow;
  }
  async getMatch(id: string) {
    return check(await this.db.from("matches").select("*").eq("id", id).maybeSingle(), "getMatch") as MatchRow | null;
  }
  async updateMatch(id: string, patch: MatchPatch) {
    return check(await this.db.from("matches").update(patch).eq("id", id).select("*").single(), "updateMatch") as MatchRow;
  }
  async openMatchesFor(userId: string) {
    return check(
      await this.db
        .from("matches")
        .select("*")
        .in("status", ["proposed", "a_yes"])
        .or(`user_a.eq.${userId},user_b.eq.${userId}`)
        .order("created_at", { ascending: false })
        .limit(10),
      "openMatchesFor",
    ) as MatchRow[];
  }
  async groupedMatchFor(userId: string) {
    return check(
      await this.db
        .from("matches")
        .select("*")
        .eq("status", "grouped")
        .or(`user_a.eq.${userId},user_b.eq.${userId}`)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      "groupedMatchFor",
    ) as MatchRow | null;
  }
  async matchByGroupChat(chatId: string) {
    return check(
      await this.db
        .from("matches")
        .select("*")
        .eq("linq_group_chat_id", chatId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      "matchByGroupChat",
    ) as MatchRow | null;
  }
  async staleMatches(before: Date) {
    return check(
      await this.db.from("matches").select("*").in("status", ["proposed", "a_yes"]).lt("created_at", before.toISOString()).limit(200),
      "staleMatches",
    ) as MatchRow[];
  }
  async groupsToClose(pollClosedBefore: Date) {
    return check(
      await this.db
        .from("matches")
        .select("*")
        .eq("status", "grouped")
        .lt("poll_closes_at", pollClosedBefore.toISOString())
        .limit(200),
      "groupsToClose",
    ) as MatchRow[];
  }

  async insertTurn(turn: NewTurn) {
    const result = await this.db.from("turns").insert(turn).select("*").single();
    if (result.error?.code === "23505") return null; // unique violation on linq_message_id
    return check(result, "insertTurn") as Turn;
  }
  async recentTurns(limit: number) {
    return check(
      await this.db.from("turns").select("*").order("id", { ascending: false }).limit(limit),
      "recentTurns",
    ) as Turn[];
  }
  async outboundAfter(userId: string, afterId: number) {
    return check(
      await this.db
        .from("turns")
        .select("*")
        .eq("user_id", userId)
        .eq("direction", "out")
        .gt("id", afterId)
        .order("id", { ascending: true })
        .limit(50),
      "outboundAfter",
    ) as Turn[];
  }

  async createRun(input: NewRun) {
    return check(await this.db.from("luxor_runs").insert(input).select("*").single(), "createRun") as LuxorRun;
  }
  async updateRun(id: string, patch: RunPatch) {
    return check(await this.db.from("luxor_runs").update(patch).eq("id", id).select("*").single(), "updateRun") as LuxorRun;
  }
  async getRun(id: string) {
    return check(await this.db.from("luxor_runs").select("*").eq("id", id).maybeSingle(), "getRun") as LuxorRun | null;
  }
  async recentRuns(limit: number) {
    return check(
      await this.db.from("luxor_runs").select("*").order("started_at", { ascending: false }).limit(limit),
      "recentRuns",
    ) as LuxorRun[];
  }
  async latestRunFor(userId: string, kind: LuxorRun["kind"]) {
    return check(
      await this.db
        .from("luxor_runs")
        .select("*")
        .eq("user_id", userId)
        .eq("kind", kind)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      "latestRunFor",
    ) as LuxorRun | null;
  }
  async staleRuns(before: Date) {
    return check(
      await this.db
        .from("luxor_runs")
        .select("*")
        .in("status", ["starting", "running"])
        .lt("started_at", before.toISOString())
        .limit(100),
      "staleRuns",
    ) as LuxorRun[];
  }

  async spotsNear(lat: number, lng: number, radiusM: number, freshAfter: Date) {
    const data = check(
      await this.db.rpc("spots_near", {
        p_lat: lat,
        p_lng: lng,
        p_radius_m: radiusM,
        p_fresh_after: freshAfter.toISOString(),
      }),
      "spotsNear",
    );
    return (data as Spot[]) ?? [];
  }
  async upsertSpots(spots: Spot[]) {
    if (spots.length === 0) return;
    check(
      await this.db.from("spots").upsert(
        spots.map((spot) => ({ ...spot, fetched_at: nowIso() })),
        { onConflict: "osm_id" },
      ),
      "upsertSpots",
    );
  }

  async budgetTotals() {
    const data = check(await this.db.rpc("budget_totals"), "budgetTotals") as Row[] | Row;
    const row = (Array.isArray(data) ? data[0] : data) ?? {};
    return { sentToday: Number(row.sent_today ?? 0), sentTotal: Number(row.sent_total ?? 0) };
  }
  async reserveSend(mode: "total" | "daily", limit: number) {
    return Boolean(check(await this.db.rpc("reserve_send", { p_mode: mode, p_limit: limit }), "reserveSend"));
  }
  async rateLimitHit(key: string, windowStart: Date) {
    return Number(
      check(await this.db.rpc("rate_limit_hit", { p_key: key, p_window: windowStart.toISOString() }), "rateLimitHit"),
    );
  }

  async upsertProspect(input: NewProspect) {
    check(await this.db.from("prospects").upsert({ ...input, updated_at: nowIso() }, { onConflict: "user_id" }), "upsertProspect");
  }
  async getProspect(userId: string) {
    return check(await this.db.from("prospects").select(PROSPECT_COLUMNS).eq("user_id", userId).maybeSingle(), "getProspect") as Prospect | null;
  }
  async getProspectByCode(code: string) {
    return check(await this.db.from("prospects").select(PROSPECT_COLUMNS).eq("claim_code", code).maybeSingle(), "getProspectByCode") as Prospect | null;
  }
  async prospectClaimedBy(userId: string) {
    const data = check(
      await this.db.from("prospects").select(PROSPECT_COLUMNS).eq("claimed_by", userId).eq("status", "emailed").limit(1),
      "prospectClaimedBy",
    ) as Prospect[];
    return data?.[0] ?? null;
  }
  async moveProspect(userId: string, from: ProspectStatus[], patch: ProspectPatch) {
    const data = check(
      await this.db
        .from("prospects")
        .update({ ...patch, updated_at: nowIso() })
        .eq("user_id", userId)
        .in("status", from)
        .select("user_id"),
      "moveProspect",
    ) as Row[];
    return (data ?? []).length === 1;
  }

  async addInvite(inviter: string, target: string) {
    const result = await this.db.from("invites").insert({ inviter, target });
    if (result.error?.code === "23505") return false;
    check(result, "addInvite");
    return true;
  }
  async waitingInvites(target?: string) {
    let query = this.db.from("invites").select("*").eq("status", "waiting");
    if (target !== undefined) query = query.eq("target", target);
    return (check(await query.order("created_at", { ascending: true }).limit(500), "waitingInvites") as Invite[]) ?? [];
  }
  async updateInvite(id: string, patch: Partial<Pick<Invite, "status" | "target">>) {
    check(await this.db.from("invites").update(patch).eq("id", id), "updateInvite");
  }

  async getGeocache(query: string) {
    const row = check(
      await this.db.from("geocache").select("lat,lng,city,found").eq("query", query).maybeSingle(),
      "getGeocache",
    ) as Row | null;
    if (!row) return null;
    if (!row.found) return "miss" as const;
    return { lat: Number(row.lat), lng: Number(row.lng), city: (row.city as string | null) ?? null };
  }
  async setGeocache(query: string, value: Geo | null) {
    check(
      await this.db.from("geocache").upsert(
        value ? { query, ...value, found: true, fetched_at: nowIso() } : { query, found: false, fetched_at: nowIso() },
        { onConflict: "query" },
      ),
      "setGeocache",
    );
  }

  async upsertStartups(startups: Startup[]) {
    if (startups.length === 0) return;
    check(
      await this.db.from("startups").upsert(
        startups.map((startup) => ({ ...startup, scraped_at: nowIso() })),
        { onConflict: "url" },
      ),
      "upsertStartups",
    );
  }
  async listStartups(limit: number) {
    return check(
      await this.db
        .from("startups")
        .select("name,url,yc_batch,one_liner,hiring,founders,city,lat,lng,source")
        .order("scraped_at", { ascending: false })
        .limit(limit),
      "listStartups",
    ) as Startup[];
  }
}

// --------------------------------------------------------------- factory

const globalStore = globalThis as unknown as { __mokaStore?: Store; __mokaStoreKey?: string };

/** Supabase when configured, otherwise one in-memory store per process (kept on globalThis across hot reloads). */
export function getStore(): Store {
  const key = supabaseConfigured() ? `supabase:${config.supabaseUrl}` : "memory";
  if (globalStore.__mokaStore && globalStore.__mokaStoreKey === key) return globalStore.__mokaStore;
  const store: Store = supabaseConfigured()
    ? new SupabaseStore(
        createClient(config.supabaseUrl!, config.supabaseServiceRoleKey!, {
          auth: { persistSession: false, autoRefreshToken: false },
        }),
      )
    : new MemoryStore();
  globalStore.__mokaStore = store;
  globalStore.__mokaStoreKey = key;
  return store;
}

/** For tests: replace the process store. */
export function setStore(store: Store | undefined): void {
  globalStore.__mokaStore = store;
  globalStore.__mokaStoreKey = store ? (store.kind === "memory" ? "memory" : `supabase:${config.supabaseUrl}`) : undefined;
}
