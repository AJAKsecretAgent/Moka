// What someone does. `kind` stays the two buckets the matcher was built on
// (founder, engineer); anyone else keeps `kind` null and their own word for
// the job in `enriched.role` ("designer", "product manager", "barista").
// No answer is refused: a role Moka has no rule for is kept as written.

import type { Enriched, Kind } from "./types";

export type Role = { kind: Kind | null; role: string | null };

const RULES: { role: string; pattern: RegExp }[] = [
  { role: "designer", pattern: /\bdesign(er|ers|ing)?\b|\bux\b|\bui\b/ },
  { role: "product manager", pattern: /\bproduct (manager|lead|person|owner)\b|\bpm\b|\bin product\b/ },
  { role: "data scientist", pattern: /\bdata scien/ },
  { role: "researcher", pattern: /\bresearch(er|ing)?\b|\bscientist\b|\bphd\b/ },
  { role: "student", pattern: /\bstudent\b|\bundergrad\b|\bin (college|school|university)\b/ },
  { role: "marketer", pattern: /\bmarket(er|ing)\b|\bgrowth\b/ },
  { role: "salesperson", pattern: /\bsales\b|\bbizdev\b|\bbusiness development\b/ },
  { role: "operator", pattern: /\boperat(or|ions)\b|\bops\b|\bchief of staff\b/ },
  { role: "investor", pattern: /\binvest(or|ing)\b|\bvc\b|\bangel\b/ },
  { role: "recruiter", pattern: /\brecruiter\b/ },
  { role: "writer", pattern: /\bwriter\b|\bjournalist\b/ },
  { role: "creator", pattern: /\bcreator\b|\byoutuber\b|\bstreamer\b/ },
  { role: "artist", pattern: /\bartist\b|\billustrator\b|\bmusician\b/ },
  { role: "analyst", pattern: /\banalyst\b/ },
  { role: "consultant", pattern: /\bconsultant\b|\bfreelanc/ },
  { role: "builder", pattern: /\bbuilder\b|\bmaker\b|\btinkerer\b/ },
];

/** Words that are an opening or a goal, never a job. */
const NOT_A_ROLE = new Set([
  "hi", "hey", "hello", "yo", "sup", "start", "ok", "okay", "yes", "no", "what", "why", "who", "how", "help", "huh", "hmm",
  "test", "testing", "login", "log in", "sign in", "signin", "stop", "moka", "card", "invite", "spin", "coffee", "chat", "cofounder", "co-founder", "hiring", "hire", "job", "jobs", "work", "both", "neither",
  "all", "none", "idk", "nothing", "anything", "something", "thanks", "cool", "nice", "bit", "little", "fan", "lot", "the", "a", "an",
]);

function lower(text: string): string {
  return text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
}

/** Lowercase letters, spaces and hyphens, at most three words and 30 characters. */
export function cleanRole(text: string | null | undefined): string | null {
  const words = lower(text ?? "")
    .replace(/[^a-z' -]/g, " ")
    .replace(/^(an?|the)\s+/, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  const role = words.join(" ").slice(0, 30).trim();
  if (role.length < 2 || words.every((word) => NOT_A_ROLE.has(word))) return null;
  return role;
}

export function founderOrEngineer(text: string): Kind | null {
  const t = lower(text);
  const founder = t.search(/(?<!co-?)\bfounder\b|\bceo\b|\bcto\b|my (startup|company)|\bi run\b|\bstarted a\b/);
  const engineer = t.search(/\bengineer|\bdeveloper|\bdev\b|\bswe\b|\bprogrammer|\bcoder\b|\bhacker\b/);
  if (founder === -1 && engineer === -1) return null;
  if (founder === -1) return "engineer";
  if (engineer === -1) return "founder";
  return founder <= engineer ? "founder" : "engineer";
}

/** A role named in the text by one of the rules above, the earliest one winning. */
export function knownRole(text: string): string | null {
  const t = lower(text);
  let best: { role: string; at: number } | null = null;
  for (const rule of RULES) {
    const at = t.search(rule.pattern);
    if (at !== -1 && (!best || at < best.at)) best = { role: rule.role, at };
  }
  return best?.role ?? null;
}

const CLAUSE_END = /[,.;:!?()]| - | and | but | looking| who | that | at | in | for | from | after | here| interested| wanting| trying| hoping| so /;

/**
 * Reads "what do you do" out of a message by keyword. Founder and engineer
 * first, then the known roles, then whatever follows "I'm a ...", then a
 * short answer taken as written ("barista"), unless `bare` is false (a first
 * text is not yet an answer to anything). Null when it says nothing.
 */
export function parseRole(text: string, options: { bare?: boolean } = {}): Role | null {
  const kind = founderOrEngineer(text);
  if (kind) return { kind, role: null };
  const known = knownRole(text);
  if (known) return { kind: null, role: known };

  const t = lower(text);
  const stated = t.match(/\b(?:i'?m|i am|i work as|working as|work as)\s+an?\s+([a-z][a-z' -]{1,40})/)?.[1];
  if (stated) {
    const role = cleanRole(stated.split(CLAUSE_END)[0]);
    if (role) return { kind: null, role };
  }
  if (options.bare === false) return null;
  const first = t.split(CLAUSE_END)[0].trim();
  if (/^[a-z][a-z' -]*$/.test(first) && first.split(" ").length <= 3 && !/^(i|we|my|just|not)\b/.test(first)) {
    const role = cleanRole(first);
    if (role) return { kind: null, role };
  }
  return null;
}

type HasRole = { kind: Kind | null; enriched?: Pick<Enriched, "role"> | null };

/** "designer", "founder", or null when nothing is known. */
export function roleOf(person: HasRole | null | undefined): string | null {
  return person?.enriched?.role ?? person?.kind ?? null;
}

/** "a designer", "an engineer", "someone". */
export function roleNoun(person: HasRole | null | undefined): string {
  const role = roleOf(person);
  if (!role) return "someone";
  return `${/^[aeiou]/i.test(role) ? "an" : "a"} ${role}`;
}

/** The profile's `enriched` with the role set (or cleared, for founders and engineers). */
export function withRole(enriched: Enriched | null, role: string | null): Enriched | null {
  if (!role) {
    if (!enriched || enriched.role == null) return enriched;
    return { ...enriched, role: null };
  }
  return { ...(enriched ?? {}), role };
}
