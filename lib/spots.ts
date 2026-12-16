// Hangout spots (PLAN section 10): Overpass around the midpoint of two
// people, cached for 7 days, 3 picks weighted toward cafes for the poll.

import type { Store } from "./db";
import { searchNear } from "./geo";
import { haversineKm } from "./matcher";
import type { LatLng, Spot } from "./types";

const OVERPASS = "https://overpass-api.de/api/interpreter";
export const SPOT_RADIUS_M = 1500;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const WEIGHT: Record<Spot["kind"], number> = { cafe: 3, restaurant: 1, park: 1 };

export function midpoint(a: LatLng, b: LatLng): LatLng {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

type OverpassElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

async function overpass(center: LatLng): Promise<Spot[]> {
  const around = `around:${SPOT_RADIUS_M},${center.lat},${center.lng}`;
  const query = `[out:json][timeout:10];(nwr["amenity"~"^(cafe|restaurant)$"]["name"](${around});nwr["leisure"="park"]["name"](${around}););out center 80;`;
  const response = await fetch(OVERPASS, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Moka/0.1" },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(7_000),
  });
  if (!response.ok) throw new Error(`overpass ${response.status}`);
  const body = (await response.json()) as { elements?: OverpassElement[] };
  const spots: Spot[] = [];
  for (const element of body.elements ?? []) {
    const lat = element.lat ?? element.center?.lat;
    const lng = element.lon ?? element.center?.lon;
    const name = element.tags?.name?.trim();
    if (lat === undefined || lng === undefined || !name) continue;
    const kind: Spot["kind"] = element.tags?.leisure === "park" ? "park" : element.tags?.amenity === "cafe" ? "cafe" : "restaurant";
    spots.push({ osm_id: `${element.type}/${element.id}`, name: name.slice(0, 60), kind, lat, lng });
  }
  return spots;
}

/** Nominatim box search for cafes and parks, used when Overpass is down. */
async function nominatimSpots(center: LatLng): Promise<Spot[]> {
  const spots: Spot[] = [];
  for (const what of ["cafe", "park"] as const) {
    for (const hit of await searchNear(what, center, SPOT_RADIUS_M)) {
      // The search area is a box; keep the circle.
      if (haversineKm(center, hit) * 1000 > SPOT_RADIUS_M) continue;
      const kind: Spot["kind"] = hit.type === "park" ? "park" : hit.type === "cafe" ? "cafe" : "restaurant";
      spots.push({ osm_id: hit.osmId, name: hit.name.slice(0, 60), kind, lat: hit.lat, lng: hit.lng });
    }
  }
  return spots;
}

/**
 * Cached spots within 1.5 km of the point. On a cache miss it asks
 * Overpass, then Nominatim if Overpass is down or busy (it often is).
 */
export async function spotsAround(store: Store, center: LatLng): Promise<Spot[]> {
  const fresh = await store.spotsNear(center.lat, center.lng, SPOT_RADIUS_M, new Date(Date.now() - TTL_MS));
  if (fresh.length >= 3) return fresh;
  for (const [name, source] of [
    ["overpass", overpass],
    ["nominatim", nominatimSpots],
  ] as const) {
    try {
      const fetched = await source(center);
      if (fetched.length === 0) continue;
      await store.upsertSpots(fetched);
      return fetched;
    } catch (error) {
      console.warn(`[spots] ${name} failed:`, error instanceof Error ? error.message : error);
    }
  }
  return fresh;
}

/** Weighted sample without replacement. */
export function pickSpots(spots: Spot[], count: number, random: () => number = Math.random): Spot[] {
  const pool = [...new Map(spots.map((spot) => [spot.name.toLowerCase(), spot])).values()];
  const picked: Spot[] = [];
  while (picked.length < count && pool.length > 0) {
    const total = pool.reduce((sum, spot) => sum + WEIGHT[spot.kind], 0);
    let roll = random() * total;
    let index = 0;
    for (; index < pool.length - 1; index++) {
      roll -= WEIGHT[pool[index].kind];
      if (roll < 0) break;
    }
    picked.push(pool.splice(index, 1)[0]);
  }
  return picked;
}

/** Short label for a poll option or a spin: "Blue Bottle (cafe, 0.4 km)". */
export function spotLabel(spot: Spot, from?: LatLng): string {
  const km = from ? haversineKm(from, spot) : null;
  const distance = km === null ? "" : `, ${km < 1 ? km.toFixed(1) : Math.round(km)} km`;
  return `${spot.name} (${spot.kind}${distance})`.slice(0, 80);
}

const FALLBACK_OPTIONS = ["A cafe halfway between you", "A walk and a coffee to go", "A video call first"];

/** Three poll options around the midpoint, or generic ones if there is no data. */
export async function pollOptions(store: Store, a: LatLng | null, b: LatLng | null): Promise<string[]> {
  const center = a && b ? midpoint(a, b) : (a ?? b);
  if (!center) return FALLBACK_OPTIONS;
  const picks = pickSpots(await spotsAround(store, center), 3);
  if (picks.length < 2) return FALLBACK_OPTIONS;
  return picks.map((spot) => spotLabel(spot, center));
}

/** One random spot for `spin`, or null when there are none. */
export async function spin(store: Store, a: LatLng | null, b: LatLng | null): Promise<string | null> {
  const center = a && b ? midpoint(a, b) : (a ?? b);
  if (!center) return null;
  const [pick] = pickSpots(await spotsAround(store, center), 1);
  return pick ? spotLabel(pick, center) : null;
}
