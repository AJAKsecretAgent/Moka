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

function gotIt(kind: Kind | null, pitch: string): string {
  return kind === "founder" ? `Got it, you're building ${pitchPhrase(pitch)}.` : `Got it, you work on ${pitchPhrase(pitch)}.`;
}

export const T = {
  welcome:
    "Hey, I'm Moka. I set up coffee chats between people who build things near you, no resumes. Stay with me to the end (about 2 minutes) and you're in the Moka Builder Database.\n\nFirst: what do you do (founder, engineer, designer, anything goes), and what are you after: coffee, a cofounder, or hiring?",
  askKindAgain: "Quick one first: what do you do? Founder, engineer, designer, anything goes. And is it coffee, a cofounder, or hiring?",
  askSite: "Nice. Which neighborhood or city are you in? Add a site, GitHub or LinkedIn if you have one.",
  /** One message: the whole vibe check. */
  vibeCheck: vibeCheckMessage("Nice."),
  vibeRetry: VIBE_RETRY,
  /** "vibe check" from someone already onboarded. */
  vibeCheckAgain: vibeCheckMessage("Sure."),
  login: (url: string) => `Tap to sign in to Moka on the web. It works once and expires in 15 minutes: ${url}`,
  loginOff: "Signing in on the web isn't switched on yet. Everything still works right here by text.",
  card: (url: string) => `Here's your Moka card, share it if you like: ${url}`,
  vibeSaved: (archetype: string | null) =>
    archetype ? `You're ${article(archetype)} ${archetype}. Saved, I'll use it for your next intro.` : "No problem, nothing changed.",
  /** After the vibe check, folded into the site question so it costs no extra message. */
  vibeDone: (archetype: string | null) =>
    archetype
      ? `You're ${article(archetype)} ${archetype}. Last bit: which neighborhood or city are you in? Add a site, GitHub or LinkedIn if you have one, it's optional.`
      : "Got it. Last bit: which neighborhood or city are you in? Add a site, GitHub or LinkedIn if you have one, it's optional.",
  askPlace: "Got it. Which neighborhood or city are you in? (Or text 'skip' and tell me later.)",
  placeNotFound: (place: string) => `I couldn't find "${place.slice(0, 40)}" on a map. Try a city name, like Palo Alto, or text 'skip'.`,
  /** Asked for an intro before giving a place. */
  needPlace: "I need to know where you are first. Which neighborhood or city are you in?",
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

  /** In without a place: on the list, and matched as soon as they say where they are. */
  readyNoPlace: (kind: Kind | null, pitch: string) =>
    `${gotIt(kind, pitch)} You're in. Text me 'my city is ...' whenever you like and I'll start finding people near you.`,

  /** `who` is "a designer", "an engineer", "someone" (roleNoun in lib/roles.ts). */
  propose: (name: string | null, who: string, rationale: string) =>
    name
      ? `${name} is ${rationale}. Want an intro? (yes/no)`
      : `Found ${who} near you who is ${rationale}. Want an intro? (yes/no)`,
  /** The mirror message to the other person once A said yes. */
  mirror: (name: string | null, who: string, rationale: string) =>
    name
      ? `${name} is ${rationale}, and would like to grab coffee with you. Want an intro? (yes/no)`
      : `There's ${who} near you who is ${rationale}, and would like to grab coffee. Want an intro? (yes/no)`,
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
      ? `Forward this: "Text ${line} START to meet founders, engineers and designers near you, no resumes."`
      : "Forward this: \"Text Moka START to meet founders, engineers and designers near you, no resumes.\"",
  /** "START <code>" from someone already in, with nobody waiting on them. */
  claimedReady: "You're already in, and your profile is the one on the map now. Text 'coffee with a founder this week' whenever you want.",
  updated: "Updated.",
  help: "I find you one person nearby worth a coffee (founders, engineers, designers, anyone building), then open a group chat with you both. Text 'coffee with a founder this week' to start, 'vibe check' to redo your personality test, 'my card' for your profile card, or 'login' to sign in on the web.",
  smalltalk: "Ha. When you want an intro, text 'coffee with a founder this week'.",
};
