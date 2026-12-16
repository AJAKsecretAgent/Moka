// Every message Moka sends. Short, lowercase-friendly, at most 2 sentences,
// never a list of people. No message here contains a URL, because the first
// message of a Linq chat cannot carry one.

import { pitchPhrase } from "../matcher";
import { VIBE_RETRY, vibeCheckMessage } from "../personality";
import type { Kind } from "../types";

export function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : null;
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? "an" : "a";
}

function kindNoun(kind: Kind | null | undefined): string {
  return kind === "engineer" ? "an engineer" : "a founder";
}

function gotIt(kind: Kind | null, pitch: string): string {
  return kind === "engineer" ? `Got it, you work on ${pitchPhrase(pitch)}.` : `Got it, you're building ${pitchPhrase(pitch)}.`;
}

export const T = {
  welcome:
    "Hey, I'm Moka. I set up coffee chats between founders and engineers near you, no resumes. Stay with me to the end (about 2 minutes) and you're in the Moka Builder Database.\n\nFirst: are you a founder or an engineer, and what are you after: coffee, a cofounder, or hiring?",
  askKindAgain: "Quick one first: are you a founder or an engineer? And is it coffee, a cofounder, or hiring?",
  askSite: "Nice. Send me your startup's site (or GitHub/LinkedIn) and the neighborhood or city you're in.",
  /** One message: the whole vibe check. */
  vibeCheck: vibeCheckMessage("Nice."),
  vibeRetry: VIBE_RETRY,
  /** "vibe check" from someone already onboarded. */
  vibeCheckAgain: vibeCheckMessage("Sure."),
  card: (url: string) => `Here's your Moka card, share it if you like: ${url}`,
  vibeSaved: (archetype: string | null) =>
    archetype ? `You're ${article(archetype)} ${archetype}. Saved, I'll use it for your next intro.` : "No problem, nothing changed.",
  /** After the vibe check, folded into the site question so it costs no extra message. */
  vibeDone: (archetype: string | null) =>
    archetype
      ? `You're ${article(archetype)} ${archetype}. Last bit: send me your startup's site (or GitHub/LinkedIn) and the neighborhood or city you're in.`
      : "Got it. Last bit: send me your startup's site (or GitHub/LinkedIn) and the neighborhood or city you're in.",
  askPlace: "Got it. Which neighborhood or city are you in?",
  placeNotFound: (place: string) => `I couldn't find "${place.slice(0, 40)}" on a map. Try a city name, like Palo Alto.`,
  reading: "Reading your site now, give me a minute.",
  stillReading: "Still reading your site, almost there.",
  askOneLiner: "Give me one line on what you're building or working on. No resume, just the thing.",
  enrichFailed: "I couldn't read your site. Send me one line on what you're building instead.",
  enrichTimedOut: "Reading your site took too long. Send me one line on what you're building instead.",
  ready: (kind: Kind | null, pitch: string) => `${gotIt(kind, pitch)} Text me something like 'coffee with a founder this week' whenever you want.`,
  /** End of onboarding with a first intro already lined up: still one message. */
  readyWithMatch: (kind: Kind | null, pitch: string, proposal: string) => `${gotIt(kind, pitch)} You're in.\n\n${proposal}`,
  readyNoMatch: (kind: Kind | null, pitch: string) =>
    `${gotIt(kind, pitch)} You're in. Nobody near you yet, so you're first in line: when someone good joins nearby, I'll text you.`,

  propose: (name: string | null, kind: Kind | null, rationale: string) =>
    name
      ? `${name} is ${rationale}. Want an intro? (yes/no)`
      : `Found ${kindNoun(kind)} near you who is ${rationale}. Want an intro? (yes/no)`,
  /** The mirror message to the other person once A said yes. */
  mirror: (name: string | null, kind: Kind | null, rationale: string) =>
    name
      ? `${name} is ${rationale}, and would like to grab coffee with you. Want an intro? (yes/no)`
      : `There's ${kindNoun(kind)} near you who is ${rationale}, and would like to grab coffee. Want an intro? (yes/no)`,
  askedThem: "Asked them. If they're in, I'll open a group chat with you both.",
  demoSaidYes: "They're in. Opening a group chat with you both now.",
  bothYes: "They're in too. Opening a group chat with you both now.",
  declinedOk: "No problem. Text me whenever you want another intro.",
  theyDeclined: "They can't make it this time. Want me to find someone else?",
  noWorries: "No worries, maybe next time.",
  nothingPending: "Nothing waiting on you right now. Text 'coffee with a founder this week' and I'll find someone.",
  stillWaiting: "Still waiting to hear back from them. I'll text you as soon as they answer.",
  nobodyNear: "Nobody new near you yet. When someone good joins nearby, I'll text you. Text 'invite' for a line to send a friend.",

  /** First message of the group chat. Polls have no question, so this says what the poll is for. */
  groupOpener: (opener: string, a: string | null, b: string | null) => {
    // Without a name, "{me}, meet {them}" reads as "Hey, meet Priya", "Hi {me} and {them}" as
    // "Hi you two" (both people read the group, so "you and Priya" is ambiguous); elsewhere "{me}" becomes "you".
    const unnamedPair = /\{me\} and \{them\}|\{them\} and \{me\}/g;
    const text = opener
      .replace(unnamedPair, (pair) => (a && b ? pair : "you two"))
      .replace(/^\{me\}/, a ?? "Hey")
      .replaceAll("{me}", a ?? "you")
      .replaceAll("{them}", b ?? "your match");
    return `${text} Vote on the poll below for where to meet, or text 'spin' for another spot.`;
  },
  groupName: (a: string | null, b: string | null) => (a && b ? `Moka: ${a} × ${b}` : "Moka: coffee intro"),
  dmFallback: (otherName: string | null, handle: string, spots: string[]) =>
    `${otherName ?? "They"} said yes too, reach them at ${handle}. Spots near you both: ${spots.join(", ")}.`,
  spin: (label: string) => `How about ${label}?`,
  noSpots: "I couldn't find spots near you both, pick any cafe halfway.",
  noGroup: "Spin works once you have an intro going. Text 'coffee with a founder this week' first.",

  invite: (line: string | null) =>
    line
      ? `Forward this: "Text ${line} START to meet founders and engineers near you, no resumes."`
      : "Forward this: \"Text Moka START to meet founders and engineers near you, no resumes.\"",
  updated: "Updated.",
  help: "I find you one founder or engineer nearby worth a coffee, then open a group chat with you both. Text 'coffee with a founder this week' to start, 'vibe check' to redo your personality test, or 'my card' for your profile card.",
  smalltalk: "Ha. When you want an intro, text 'coffee with a founder this week'.",
};
