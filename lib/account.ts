// What the signed-in page (/me) shows: the person's own profile and the
// intros that are in motion. Only ever built for the session's own user.

import { cardToken, cardView } from "./card";
import type { Store } from "./db";
import { redactPhone } from "./redact";
import { firstName } from "./brain/templates";
import { roleNoun } from "./roles";
import type { User } from "./types";

export type IntroLine = { id: string; state: "answer" | "waiting" | "grouped"; text: string };

function who(other: User | null): string {
  return firstName(other?.display_name) ?? `${roleNoun(other).replace(/^./, (first) => first.toUpperCase())} near you`;
}

/** Intros the person already heard about by text. An offer still waiting on the other side's first yes is left out. */
export async function introLines(store: Store, user: User): Promise<IntroLine[]> {
  const [open, grouped] = await Promise.all([store.openMatchesFor(user.id), store.groupedMatchFor(user.id)]);
  const lines: IntroLine[] = [];
  for (const match of open) {
    const isA = match.user_a === user.id;
    const other = await store.getUser(isA ? match.user_b : match.user_a);
    if (isA && match.status === "proposed") {
      lines.push({ id: match.id, state: "answer", text: `${who(other)} is ${match.rationale_a}. Text Moka yes or no.` });
    } else if (isA && match.status === "a_yes") {
      lines.push({ id: match.id, state: "waiting", text: `Waiting to hear back from ${firstName(other?.display_name) ?? "them"}.` });
    } else if (!isA && match.status === "a_yes") {
      lines.push({
        id: match.id,
        state: "answer",
        text: `${who(other)} is ${match.rationale_b}, and would like to grab coffee. Text Moka yes or no.`,
      });
    }
  }
  if (grouped) {
    const other = await store.getUser(grouped.user_a === user.id ? grouped.user_b : grouped.user_a);
    lines.push({
      id: grouped.id,
      state: "grouped",
      text: `You're in a group chat with ${firstName(other?.display_name) ?? "your match"}. Text 'spin' there for another spot.`,
    });
  }
  return lines;
}

/**
 * What the profile still lacks, as things to text Moka. Nothing here keeps
 * someone out: a site is optional, and a place is only needed for intros.
 */
export function profileGaps(user: User): string[] {
  const gaps: string[] = [];
  if (!user.kind && !user.enriched?.role) gaps.push("What you do: answer Moka's first question.");
  if (user.lat === null || user.lng === null) gaps.push("Where you are, so Moka can find people near you: text \"my city is Austin\".");
  if (!user.pitch) gaps.push("One line on what you're working on.");
  if (!user.personality || user.personality.skipped) gaps.push("The vibe check: text \"vibe check\".");
  if (!user.url) gaps.push("A site, if you have one (optional): text \"my site is example.com\".");
  return gaps;
}

export async function accountView(store: Store, user: User) {
  return {
    gaps: profileGaps(user),
    ...cardView(user),
    /** "+1•••••••42" for a phone; the browser tester has no number. */
    signedInAs: user.channel === "imessage" ? redactPhone(user.sender_key) : "a browser tester profile",
    ready: user.onboarding_step === "ready",
    site: user.url,
    cardPath: `/card/${cardToken(user.id)}`,
    intros: await introLines(store, user),
  };
}
