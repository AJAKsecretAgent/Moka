"use client";

import { useEffect, useMemo, useRef } from "react";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

export type Point = { id: string; lat: number; lng: number; kind: "founder" | "engineer" };

const STYLE = "https://tiles.openfreemap.org/styles/dark";
const PALO_ALTO: [number, number] = [-122.15, 37.44];

function toGeoJSON(points: Point[]) {
  return {
    type: "FeatureCollection" as const,
    features: points.map((point) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [point.lng, point.lat] },
      properties: { id: point.id, kind: point.kind },
    })),
  };
}

/** Sends the invite and puts the answer in the popup. */
async function sendInvite(id: string, status: HTMLElement, button: HTMLButtonElement) {
  button.disabled = true;
  status.textContent = "Sending…";
  try {
    const response = await fetch("/api/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: id }),
    });
    const body = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
    status.textContent = body?.message ?? "Something went wrong. Try again in a minute.";
    if (body?.ok) button.remove();
    else button.disabled = false;
  } catch {
    status.textContent = "No connection. Try again.";
    button.disabled = false;
  }
}

/** The popup for one pin: its kind, and the invite button (or how to get one). */
function popupContent(id: string, kind: string, signedIn: boolean): HTMLElement {
  const root = document.createElement("div");
  root.className = "pin-pop";
  const title = document.createElement("strong");
  title.textContent = kind;
  root.append(title);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  if (signedIn) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Invite for coffee";
    button.addEventListener("click", () => void sendInvite(id, status, button));
    root.append(button);
  } else {
    const link = document.createElement("a");
    link.href = "/login";
    link.textContent = "Sign in to invite";
    root.append(link);
  }
  root.append(status);
  return root;
}

/**
 * Founders and engineers, at ~1 km precision (rounded on the server).
 * The map is created once; the page refreshes every 10 s and new points
 * only replace the source data.
 */
export function MapView({ points, signedIn }: { points: Point[]; signedIn: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const loaded = useRef(false);
  const key = useMemo(() => JSON.stringify(points), [points]);
  const latest = useRef(points);
  const signedInRef = useRef(signedIn);
  useEffect(() => {
    signedInRef.current = signedIn;
  }, [signedIn]);

  useEffect(() => {
    latest.current = points;
    const map = mapRef.current;
    if (map && loaded.current) (map.getSource("points") as GeoJSONSource | undefined)?.setData(toGeoJSON(points));
    // `key` changes only when the points really change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    let disposed = false;
    void import("maplibre-gl").then((maplibregl) => {
      if (disposed || !container.current) return;
      // Next bundles maplibre away from its worker file; serve the worker from public/ (see package.json postinstall).
      maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");
      const initial = latest.current;
      const map = new maplibregl.Map({
        container: container.current,
        style: STYLE,
        center: initial[0] ? [initial[0].lng, initial[0].lat] : PALO_ALTO,
        zoom: 9.5,
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      map.on("load", () => {
        map.addSource("points", { type: "geojson", data: toGeoJSON(latest.current) });
        map.addLayer({
          id: "points",
          type: "circle",
          source: "points",
          paint: {
            "circle-radius": 7,
            "circle-color": ["match", ["get", "kind"], "engineer", "#f8dcb0", "#ff6a13"],
            "circle-stroke-color": "#0c0b0a",
            "circle-stroke-width": 1.5,
            "circle-opacity": 0.9,
          },
        });
        loaded.current = true;
        const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, className: "map-popup", maxWidth: "240px" });
        map.on("mouseenter", "points", () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", "points", () => {
          map.getCanvas().style.cursor = "";
        });
        map.on("click", "points", (event) => {
          const feature = event.features?.[0];
          if (!feature) return;
          const { id, kind } = feature.properties as { id: string; kind: string };
          popup
            .setLngLat((feature.geometry as unknown as { coordinates: [number, number] }).coordinates)
            .setDOMContent(popupContent(id, kind, signedInRef.current))
            .addTo(map);
        });
        const pts = latest.current;
        if (pts.length > 1) {
          const lngs = pts.map((point) => point.lng);
          const lats = pts.map((point) => point.lat);
          map.fitBounds(
            [
              [Math.min(...lngs), Math.min(...lats)],
              [Math.max(...lngs), Math.max(...lats)],
            ],
            { padding: 40, maxZoom: 12, duration: 0 },
          );
        }
      });
    });
    return () => {
      disposed = true;
      loaded.current = false;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  return <div ref={container} className="map" role="img" aria-label="Map of founders and engineers nearby" />;
}
