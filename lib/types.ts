import type { Personality } from "./personality";

export type Channel = "imessage" | "web";
export type Kind = "founder" | "engineer";
export type Purpose = "coffee" | "cofounder" | "hiring";
export type OnboardingStep =
  | "new"
  | "asked_kind"
  | "asked_vibe"
  | "asked_vibe_again"
  | "asked_pitch"
  | "asked_oneliner"
  | "enriching"
  | "ready";

/** What the ingest route extracts from the pages the Luxor sandbox read. */
export type Enriched = {
  /** Their own word for what they do when they are neither founder nor engineer (lib/roles.ts). */
  role?: string | null;
  one_liner?: string | null;
  industry?: string | null;
  stage?: string | null;
  hiring?: boolean | null;
  stack?: string[];
  skills?: string[];
  founders?: string[];
};

export type User = {
  id: string;
  channel: Channel;
  sender_key: string;
  sender_hash: string;
  display_name: string | null;
  kind: Kind | null;
  purposes: Purpose[];
  pitch: string | null;
  url: string | null;
  enriched: Enriched | null;
  /** Character profile from the vibe check (lib/personality.ts). */
  personality: Personality | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  onboarding_step: OnboardingStep;
  embedding: number[] | null;
  opted_in_at: string | null;
  last_inbound_at: string | null;
  linq_chat_id: string | null;
  is_demo: boolean;
  created_at: string;
};

export type MatchStatus = "proposed" | "a_yes" | "b_yes" | "grouped" | "declined" | "expired" | "closed";

export type MatchRow = {
  id: string;
  user_a: string;
  user_b: string;
  purpose: Purpose;
  score: number;
  rationale_a: string;
  rationale_b: string;
  opener: string;
  status: MatchStatus;
  linq_group_chat_id: string | null;
  poll_closes_at: string | null;
  created_at: string;
};

export type Turn = {
  id: number;
  user_id: string | null;
  channel: Channel;
  direction: "in" | "out";
  body: string;
  linq_chat_id: string | null;
  linq_message_id: string | null;
  created_at: string;
};

export type LuxorRun = {
  id: string;
  kind: "enrich" | "directory";
  user_id: string | null;
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  sandbox_id: string | null;
  status: "starting" | "running" | "done" | "failed";
  error: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
};

export type Spot = {
  osm_id: string;
  name: string;
  kind: "cafe" | "restaurant" | "park";
  lat: number;
  lng: number;
};

export type Startup = {
  name: string;
  url: string;
  yc_batch: string | null;
  one_liner: string | null;
  hiring: boolean | null;
  founders: string[] | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  source: string;
};

export type LatLng = { lat: number; lng: number };

/** A pin made from a real company's public listing; see supabase/migrations/0004_prospects.sql. Never shown. */
export type ProspectStatus = "new" | "emailing" | "emailed" | "no_address" | "claimed" | "removed";

export type Prospect = {
  /** The demo profile that is the pin. */
  user_id: string;
  slug: string;
  company: string | null;
  website: string | null;
  contact_email: string | null;
  status: ProspectStatus;
  claim_code: string | null;
  emailed_at: string | null;
  claimed_by: string | null;
};

/** "Invite for coffee" from the map. */
export type Invite = {
  id: string;
  inviter: string;
  target: string;
  status: "waiting" | "matched" | "dropped";
  created_at: string;
};
