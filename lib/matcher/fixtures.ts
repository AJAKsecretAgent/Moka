// Eight made-up people around the Peninsula and San Francisco. The matcher
// tests use them, and they are also the demo profiles the browser tester
// matches against (seeded with is_demo = true).

import { localEmbedding } from "../llm";
import { personalityFromLetters } from "../personality";
import type { Kind, Purpose } from "../types";
import type { Person } from "./index";

export type Fixture = Person & { name: string; city: string };

export function person(input: {
  id: string;
  name: string;
  kind: Kind;
  purposes: Purpose[];
  pitch: string;
  city: string;
  lat: number;
  lng: number;
  industry: string;
  hiring?: boolean;
  stack?: string[];
  skills?: string[];
  /** Vibe check answers, e.g. "abbab" (lib/personality.ts). */
  vibe?: string;
}): Fixture {
  const enriched = {
    one_liner: input.pitch,
    industry: input.industry,
    stage: input.kind === "founder" ? "seed" : null,
    hiring: input.hiring ?? false,
    stack: input.stack ?? [],
    skills: input.skills ?? [],
    founders: input.kind === "founder" ? [input.name] : [],
  };
  return {
    id: input.id,
    name: input.name,
    kind: input.kind,
    purposes: input.purposes,
    pitch: input.pitch,
    city: input.city,
    lat: input.lat,
    lng: input.lng,
    enriched,
    embedding: localEmbedding(profileWords(input.kind, input.pitch, enriched)),
    personality: input.vibe ? personalityFromLetters(input.vibe) : null,
  };
}

export function profileWords(
  kind: string | null,
  pitch: string | null,
  enriched: { role?: string | null; industry?: string | null; stack?: string[]; skills?: string[] } | null,
): string {
  return [kind ?? enriched?.role, pitch, enriched?.industry, ...(enriched?.stack ?? []), ...(enriched?.skills ?? [])]
    .filter(Boolean)
    .join(" ");
}

export const FIXTURES: Fixture[] = [
  person({
    id: "00000000-0000-4000-8000-000000000001",
    name: "Maya",
    vibe: "aabbb",
    kind: "founder",
    purposes: ["hiring", "coffee"],
    pitch: "a rust control plane that keeps gpu clusters from sitting idle",
    city: "Mountain View",
    lat: 37.3894,
    lng: -122.0819,
    industry: "infrastructure",
    hiring: true,
    stack: ["rust", "kubernetes", "infra", "linux"],
    skills: ["systems engineering", "infra"],
  }),
  person({
    id: "00000000-0000-4000-8000-000000000002",
    name: "Dev",
    vibe: "bbbaa",
    kind: "founder",
    purposes: ["coffee"],
    pitch: "a shared inbox that drafts replies for independent pharmacies",
    city: "San Francisco",
    lat: 37.7765,
    lng: -122.4172,
    industry: "healthcare",
    hiring: false,
    stack: ["typescript", "postgres"],
    skills: ["sales", "operations"],
  }),
  person({
    id: "00000000-0000-4000-8000-000000000003",
    name: "Priya",
    vibe: "babaa",
    kind: "founder",
    purposes: ["cofounder", "coffee"],
    pitch: "payroll that files itself for dental clinics",
    city: "Palo Alto",
    lat: 37.4443,
    lng: -122.1598,
    industry: "fintech",
    hiring: false,
    stack: ["python", "postgres"],
    skills: ["sales", "finance", "operations"],
  }),
  person({
    id: "00000000-0000-4000-8000-000000000004",
    name: "Jonas",
    vibe: "bbbba",
    kind: "founder",
    purposes: ["cofounder", "hiring"],
    pitch: "a compiler that turns spreadsheets into audited fintech backends",
    city: "Menlo Park",
    lat: 37.4529,
    lng: -122.1817,
    industry: "fintech",
    hiring: false,
    stack: ["typescript", "postgres", "rust"],
    skills: ["backend engineering", "compilers"],
  }),
  person({
    id: "00000000-0000-4000-8000-000000000005",
    name: "Aiko",
    vibe: "aaabb",
    kind: "engineer",
    purposes: ["hiring", "coffee"],
    pitch: "rust and infra, mostly schedulers and storage for gpu clusters",
    city: "Palo Alto",
    lat: 37.4275,
    lng: -122.1697,
    industry: "infrastructure",
    stack: ["rust", "infra", "kubernetes"],
    skills: ["systems engineering", "infra"],
  }),
  person({
    id: "00000000-0000-4000-8000-000000000006",
    name: "Leo",
    vibe: "abbbb",
    kind: "engineer",
    purposes: ["coffee", "cofounder"],
    pitch: "ios apps with on-device speech models",
    city: "Redwood City",
    lat: 37.4852,
    lng: -122.2364,
    industry: "consumer",
    stack: ["swift", "python", "ml"],
    skills: ["mobile engineering", "machine learning"],
  }),
  person({
    id: "00000000-0000-4000-8000-000000000007",
    name: "Sana",
    vibe: "aaaaa",
    kind: "founder",
    purposes: ["hiring"],
    pitch: "voice agents that book repair jobs for hvac shops",
    city: "Sunnyvale",
    lat: 37.3688,
    lng: -122.0363,
    industry: "vertical ai",
    hiring: true,
    stack: ["python", "typescript", "ml"],
    skills: ["product", "sales"],
  }),
  person({
    id: "00000000-0000-4000-8000-000000000008",
    name: "Tomas",
    vibe: "bbaab",
    kind: "founder",
    purposes: ["coffee", "cofounder"],
    pitch: "satellite maps that flag failing irrigation lines for almond growers",
    city: "Palo Alto",
    lat: 37.4419,
    lng: -122.143,
    industry: "climate",
    hiring: false,
    stack: ["python", "ml", "postgres"],
    skills: ["machine learning", "data engineering"],
  }),
];

/** The worked example from the plan: an engineer in Palo Alto, Rust and infra, looking to get hired. */
export const EXAMPLE_ENGINEER: Fixture = person({
  id: "00000000-0000-4000-8000-0000000000aa",
  name: "Jay",
  kind: "engineer",
  purposes: ["hiring"],
  pitch: "rust and infra, schedulers for gpu clusters",
  city: "Palo Alto",
  lat: 37.4419,
  lng: -122.143,
  industry: "infrastructure",
  stack: ["rust", "infra"],
  skills: ["systems engineering", "infra"],
});
