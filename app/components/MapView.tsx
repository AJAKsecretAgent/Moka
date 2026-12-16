"use client";

import { useEffect, useMemo, useRef } from "react";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

export type Point = { lat: number; lng: number; label: string; kind: "user" | "demo" | "startup"; hiring?: boolean | null };

const STYLE = "https://tiles.openfreemap.org/styles/dark";
const PALO_ALTO: [number, number] = [-122.15, 37.44];

function toGeoJSON(points: Point[]) {
  return {
    type: "FeatureCollection" as const,
    features: points.map((point) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [point.lng, point.lat] },
      properties: { label: point.label, kind: point.kind, hiring: point.hiring ? 1 : 0 },
    })),
  };
}

/**
 * Startups and opted-in people, at ~1 km precision (rounded on the server).
 * The map is created once; the page refreshes every 10 s and new points
 * only replace the source data.
 */
export function MapView({ points }: { points: Point[] }) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const loaded = useRef(false);
  const key = useMemo(() => JSON.stringify(points), [points]);
  const latest = useRef(points);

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
            "circle-radius": ["match", ["get", "kind"], "startup", 5, 7],
            "circle-color": ["match", ["get", "kind"], "startup", "#f8dcb0", "user", "#ff6a13", "#b8865a"],
            "circle-stroke-color": "#0c0b0a",
            "circle-stroke-width": 1.5,
            "circle-opacity": 0.9,
          },
        });
        loaded.current = true;
        const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "map-popup" });
        map.on("mouseenter", "points", (event) => {
          const feature = event.features?.[0];
          if (!feature) return;
          map.getCanvas().style.cursor = "pointer";
          const { label, kind, hiring } = feature.properties as { label: string; kind: string; hiring: number };
          const suffix = kind === "startup" ? (hiring ? " · hiring" : "") : kind === "demo" ? " · demo profile" : "";
          popup
            .setLngLat((feature.geometry as unknown as { coordinates: [number, number] }).coordinates)
            .setText(`${label}${suffix}`)
            .addTo(map);
        });
        map.on("mouseleave", "points", () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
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

  return <div ref={container} className="map" role="img" aria-label="Map of nearby startups and members" />;
}
