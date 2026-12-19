// Onboarding: two questions, then the site is read (or a one-line pitch is
// asked for). `markReady` is the only way a user reaches `ready`, so every
// path sets `opted_in_at` and an embedding.

import type { Store } from "../db";
import { geocode } from "../geo";
import { embed } from "../llm";
import { profileWords } from "../matcher/fixtures";
import type { User } from "../types";
import type { UserPatch } from "../db";
import { extractName, parseKindAndPurposes, parseSiteAndPlace } from "./intents";
import { T } from "./templates";
import { withRole } from "../roles";
import { buildPersonality, isSkip, parseVibe, skippedPersonality } from "../personality";
import { readyMessage, type Action } from "./index"; // circular, but only called at run time

export type StepResult = { user: User; replies: string[]; actions: Action[] };

/** Sets ready, opted_in_at and the embedding in one update. */
export async function markReady(store: Store, user: User, patch: UserPatch = {}): Promise<User> {
  const next = { ...user, ...patch };
  const embedding = await embed(profileWords(next.kind, next.pitch, next.enriched));
  return store.updateUser(user.id, {
    ...patch,
    embedding,
    onboarding_step: "ready",
    opted_in_at: next.opted_in_at ?? new Date().toISOString(),
  });
}

/** A one-line pitch from free text: one sentence, at most 140 characters. */
export function cleanPitch(text: string): string {
  const first = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] ?? "";
  return first.replace(/[.!]+$/, "").slice(0, 140);
}

export async function onboard(
  store: Store,
  user: User,
  text: string,
  enrichGate: () => Promise<boolean>,
): Promise<StepResult> {
  const name = user.display_name ? null : extractName(text);
  const named: UserPatch = name ? { display_name: name } : {};

  switch (user.onboarding_step) {
    case "new": {
      // If the first text already answers question 1, skip straight to question 2.
      const parsed = await parseKindAndPurposes(text, false);
      if ((parsed.kind || parsed.role) && !/^\s*start\s*$/i.test(text)) {
        const next = await store.updateUser(user.id, {
          ...named,
          kind: parsed.kind,
          enriched: withRole(user.enriched, parsed.role),
          purposes: parsed.purposes.length ? parsed.purposes : ["coffee"],
          onboarding_step: "asked_vibe",
        });
        return { user: next, replies: [T.vibeCheck], actions: [] };
      }
      const next = await store.updateUser(user.id, { ...named, onboarding_step: "asked_kind" });
      return { user: next, replies: [T.welcome], actions: [] };
    }

    case "asked_kind": {
      const parsed = await parseKindAndPurposes(text);
      // Only a message that says nothing at all ("hi") is asked again; any role is taken.
      if (!parsed.kind && !parsed.role) {
        if (Object.keys(named).length) await store.updateUser(user.id, named);
        return { user, replies: [T.askKindAgain], actions: [] };
      }
      const next = await store.updateUser(user.id, {
        display_name: user.display_name ?? parsed.name ?? null,
        kind: parsed.kind,
        enriched: withRole(user.enriched, parsed.role),
        purposes: parsed.purposes.length ? parsed.purposes : ["coffee"],
        onboarding_step: "asked_vibe",
      });
      return { user: next, replies: [T.vibeCheck], actions: [] };
    }

    case "asked_vibe":
    case "asked_vibe_again": {
      // Someone already onboarded who texted "vibe check" goes back to ready
      // and keeps their old profile unless they answer.
      const retake = user.opted_in_at !== null;
      if (retake && (isSkip(text) || user.onboarding_step === "asked_vibe_again")) {
        const answers = isSkip(text) ? null : await parseVibe(text);
        const patch: UserPatch = answers ? { personality: buildPersonality(answers) } : {};
        const next = await store.updateUser(user.id, { ...named, ...patch, onboarding_step: "ready" });
        return { user: next, replies: [T.vibeSaved(answers ? next.personality?.archetype ?? null : null)], actions: [] };
      }
      // One retry, then move on without a profile: the test never blocks matching.
      if (isSkip(text)) {
        const next = await store.updateUser(user.id, { ...named, personality: skippedPersonality(), onboarding_step: "asked_pitch" });
        return { user: next, replies: [T.vibeDone(null)], actions: [] };
      }
      const answers = await parseVibe(text);
      if (!answers) {
        if (user.onboarding_step === "asked_vibe") {
          const next = await store.updateUser(user.id, { ...named, onboarding_step: "asked_vibe_again" });
          return { user: next, replies: [T.vibeRetry], actions: [] };
        }
        const next = await store.updateUser(user.id, { ...named, personality: skippedPersonality(), onboarding_step: "asked_pitch" });
        return { user: next, replies: [T.vibeDone(null)], actions: [] };
      }
      const personality = buildPersonality(answers);
      if (retake) {
        const next = await store.updateUser(user.id, { ...named, personality, onboarding_step: "ready" });
        return { user: next, replies: [T.vibeSaved(personality.archetype)], actions: [] };
      }
      const next = await store.updateUser(user.id, { ...named, personality, onboarding_step: "asked_pitch" });
      return { user: next, replies: [T.vibeDone(personality.archetype)], actions: [] };
    }

    case "asked_pitch": {
      // A site is optional and so is the place: "skip" carries on without one, and
      // the person is still in (they are asked again when they want an intro).
      const skipped = isSkip(text);
      const { url, place } = skipped ? { url: null, place: null } : await parseSiteAndPlace(text);
      const patch: UserPatch = { ...named };
      if (url) patch.url = url;
      if (!place && user.lat === null && !skipped) {
        const next = await store.updateUser(user.id, patch);
        return { user: next, replies: [T.askPlace], actions: [] };
      }
      if (place) {
        // "Mission, San Francisco" first as written, then each part from the broadest.
        const tries = [place, ...place.split(",").map((part) => part.trim()).filter(Boolean).reverse()];
        let geo = null;
        for (const attempt of [...new Set(tries)].slice(0, 3)) {
          geo = await geocode(store, attempt);
          if (geo) break;
        }
        if (!geo) {
          const next = await store.updateUser(user.id, patch);
          return { user: next, replies: [T.placeNotFound(place)], actions: [] };
        }
        Object.assign(patch, { lat: geo.lat, lng: geo.lng, city: geo.city ?? place });
      }
      // Someone who already has a pitch came back only to give a place.
      const siteUrl = url ?? (user.pitch ? null : user.url);
      if (siteUrl && (await enrichGate())) {
        const next = await store.updateUser(user.id, { ...patch, onboarding_step: "enriching" });
        return { user: next, replies: [T.reading], actions: [{ type: "start_enrich", userId: user.id }] };
      }
      if (user.pitch) {
        const next = await markReady(store, user, patch);
        return { user: next, replies: [await readyMessage(store, next, user.pitch)], actions: [] };
      }
      const next = await store.updateUser(user.id, { ...patch, onboarding_step: "asked_oneliner" });
      return { user: next, replies: [T.askOneLiner], actions: [] };
    }

    case "asked_oneliner": {
      const pitch = cleanPitch(text);
      if (pitch.length < 4) return { user, replies: [T.askOneLiner], actions: [] };
      const next = await markReady(store, user, { ...named, pitch });
      return { user: next, replies: [await readyMessage(store, next, pitch)], actions: [] };
    }

    default:
      return { user, replies: [], actions: [] };
  }
}
