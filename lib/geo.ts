// Geocoding through Nominatim: 1 request per second, a real User-Agent,
// and every lookup (hits and misses) cached in the store.

import { config } from "./config";
import type { Geo, Store } from "./db";

const NOMINATIM = "https://nominatim.openstreetmap.org/search";
let lastCall = 0;

async function throttle(): Promise<void> {
  const wait = lastCall + 1100 - Date.now();
  lastCall = Math.max(Date.now(), lastCall + 1100);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

export function normalizePlace(place: string): string {
  return place.toLowerCase().replace(/[^\p{L}\p{N}, ]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}

type NominatimHit = {
  lat: string;
  lon: string;
  name?: string;
  address?: { city?: string; town?: string; village?: string; suburb?: string; neighbourhood?: string; county?: string };
};

async function nominatim(place: string): Promise<Geo | null> {
  await throttle();
  const url = `${NOMINATIM}?${new URLSearchParams({ q: place, format: "jsonv2", limit: "1", addressdetails: "1" })}`;
  const response = await fetch(url, {
    headers: {
      "User-Agent": `Moka/0.1 (${config.appUrl ?? "https://github.com/AJAKsecretAgent/Moka"})`,
      "Accept-Language": "en",
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`nominatim ${response.status}`);
  const hits = (await response.json()) as NominatimHit[];
  const hit = hits[0];
  if (!hit) return null;
  const address = hit.address ?? {};
  return {
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    city: address.city ?? address.town ?? address.village ?? address.suburb ?? address.county ?? hit.name ?? null,
  };
}

export type NearbyHit = { osmId: string; name: string; type: string; lat: number; lng: number };

/**
 * Named places of one kind ("cafe", "park") inside a box around a point.
 * The fallback for spots when Overpass is down; same 1 request/second rule.
 */
export async function searchNear(what: string, center: { lat: number; lng: number }, radiusM: number): Promise<NearbyHit[]> {
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((center.lat * Math.PI) / 180));
  await throttle();
  const params = new URLSearchParams({
    q: what,
    format: "jsonv2",
    limit: "15",
    bounded: "1",
    viewbox: [center.lng - dLng, center.lat + dLat, center.lng + dLng, center.lat - dLat].join(","),
  });
  const response = await fetch(`${NOMINATIM}?${params}`, {
    headers: { "User-Agent": `Moka/0.1 (${config.appUrl ?? "https://github.com/AJAKsecretAgent/Moka"})`, "Accept-Language": "en" },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`nominatim ${response.status}`);
  const hits = (await response.json()) as Array<{ osm_type: string; osm_id: number; lat: string; lon: string; name?: string; type?: string }>;
  return hits
    .filter((hit) => hit.name)
    .map((hit) => ({ osmId: `${hit.osm_type}/${hit.osm_id}`, name: hit.name!, type: hit.type ?? what, lat: Number(hit.lat), lng: Number(hit.lon) }));
}

/** Looks a place up, cached. Returns null when it cannot be found or Nominatim is down. */
export async function geocode(store: Store, place: string): Promise<Geo | null> {
  const query = normalizePlace(place);
  if (!query) return null;
  const cached = await store.getGeocache(query);
  if (cached === "miss") return null;
  if (cached) return cached;
  try {
    const found = await nominatim(query);
    await store.setGeocache(query, found);
    return found;
  } catch (error) {
    console.warn("[geo] lookup failed:", error instanceof Error ? error.message : error);
    return null; // not cached: try again next time
  }
}
