// 567 made-up demo profiles: 27 in each of 21 cities. They are seeded with
// is_demo = true next to the 8 fixtures, so only the browser tester is ever
// matched with them and the map draws them as demo pins. Nobody here is a
// real person or a real company: first names come from lists of common given
// names, and every pitch is assembled from the word lists below.
//
// The pool is deterministic. The same index always gives the same person, so
// seeding twice updates rows instead of adding more.

import type { Purpose } from "../types";
import { person, type Fixture } from "./fixtures";

export const POOL_SIZE = 567;
export const PER_CITY = 27;

export const CITIES = [
  { city: "San Francisco", lat: 37.7749, lng: -122.4194 },
  { city: "Seattle", lat: 47.6062, lng: -122.3321 },
  { city: "Los Angeles", lat: 34.0522, lng: -118.2437 },
  { city: "Austin", lat: 30.2672, lng: -97.7431 },
  { city: "Denver", lat: 39.7392, lng: -104.9903 },
  { city: "Chicago", lat: 41.8781, lng: -87.6298 },
  { city: "New York", lat: 40.7128, lng: -74.006 },
  { city: "Boston", lat: 42.3601, lng: -71.0589 },
  { city: "Miami", lat: 25.7617, lng: -80.1918 },
  { city: "Toronto", lat: 43.6532, lng: -79.3832 },
  { city: "Vancouver", lat: 49.2827, lng: -123.1207 },
  { city: "Mexico City", lat: 19.4326, lng: -99.1332 },
  { city: "São Paulo", lat: -23.5505, lng: -46.6333 },
  { city: "London", lat: 51.5072, lng: -0.1276 },
  { city: "Paris", lat: 48.8566, lng: 2.3522 },
  { city: "Berlin", lat: 52.52, lng: 13.405 },
  { city: "Amsterdam", lat: 52.3676, lng: 4.9041 },
  { city: "Stockholm", lat: 59.3293, lng: 18.0686 },
  { city: "Tel Aviv", lat: 32.0853, lng: 34.7818 },
  { city: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  { city: "Singapore", lat: 1.3521, lng: 103.8198 },
] as const;

// 189 common given names, so each is used exactly three times, in three different cities.
const NAMES = (
  "Aaron Abby Adele Adrian Aisha Akira Alba Alec Alina Amara Amir Ana Andre Anika Anton Arjun Astrid Ayla " +
  "Bao Beatriz Ben Bianca Bodhi Boris Brenda Bruno Callum Camila Carmen Cedric Chen Chiara Clara Cole Corinne Cyrus " +
  "Dalia Damon Daria Dario Deepa Diego Dina Dmitri Dora Eamon Edith Elena Eli Elif Emre Enzo Esme Ethan " +
  "Fatima Felix Fiona Flora Franco Freya Gabriel Gemma Gia Gideon Greta Gus Hana Hassan Hazel Hector Helga Hugo " +
  "Ian Idris Ines Ingrid Isaac Ivy Jada Jamal Jana Jasper Jin Joaquin Kai Kaito Karina Kofi Kira Kwame " +
  "Lars Layla Lena Liam Lina Lucia Malik Mara Marco Mei Milan Mina Nadia Naoki Nico Nia Noor Nora " +
  "Olga Omar Oona Orla Oscar Otto Pablo Paloma Pavel Petra Pia Pranav Quinn Rafael Rania Reza Rina Rohan " +
  "Rosa Ruben Ryo Sadie Samir Selin Sofia Soren Stella Sunil Tadeo Talia Tariq Tessa Theo Thiago Tobias Uma " +
  "Valentina Vera Vikram Vince Wanda Wes Willa Xavier Yara Yusuf Zane Zara Zeynep Zoe Abel Agnes Bram Celia " +
  "Dante Elsa Emeka Farah Goran Hye Imani Jonah Keiko Luca Mateo Nikhil Odette Paz Remy Sami Silas Tavi " +
  "Ulla Viktor Wren Yuki Zofia Ada Bea Cato Dov"
).split(" ");

const PRODUCTS = [
  "a scheduling tool", "an inbox that drafts replies", "a billing system that reconciles itself", "voice agents that take bookings",
  "a pricing engine", "a compliance checker", "a route planner", "an inventory forecaster", "a claims assistant",
  "a field notes app", "a quoting tool", "a hiring pipeline", "an onboarding flow builder", "a document reader",
  "a payments ledger", "a maintenance tracker", "a demand planner", "a contract reviewer", "a patient intake form that fills itself",
  "a fraud screen", "a dispatch board", "a spend tracker", "a data room", "a returns desk", "a supplier portal",
  "an energy audit tool", "a tutoring companion",
];

const AUDIENCES = [
  { who: "independent pharmacies", industry: "healthcare" },
  { who: "dental clinics", industry: "healthcare" },
  { who: "physical therapy studios", industry: "healthcare" },
  { who: "hvac shops", industry: "vertical ai" },
  { who: "roofing contractors", industry: "vertical ai" },
  { who: "auto repair garages", industry: "vertical ai" },
  { who: "freight brokers", industry: "logistics" },
  { who: "last-mile couriers", industry: "logistics" },
  { who: "cold storage warehouses", industry: "logistics" },
  { who: "community banks", industry: "fintech" },
  { who: "freelance accountants", industry: "fintech" },
  { who: "small insurers", industry: "fintech" },
  { who: "almond growers", industry: "climate" },
  { who: "rooftop solar installers", industry: "climate" },
  { who: "water utilities", industry: "climate" },
  { who: "indie game studios", industry: "consumer" },
  { who: "neighbourhood gyms", industry: "consumer" },
  { who: "language learners", industry: "consumer" },
  { who: "platform teams", industry: "infrastructure" },
  { who: "ml research labs", industry: "infrastructure" },
  { who: "security teams", industry: "infrastructure" },
];

const FOUNDER_STACKS = [
  ["typescript", "postgres"], ["python", "postgres"], ["python", "ml"], ["rust", "kubernetes", "infra"],
  ["typescript", "python", "ml"], ["go", "postgres", "infra"], ["swift", "typescript"], ["python", "typescript"],
];
const TECHNICAL_SKILLS = [
  ["backend engineering", "systems engineering"], ["machine learning", "data engineering"],
  ["full stack engineering", "product"], ["infra", "security"],
];
const NON_TECHNICAL_SKILLS = [
  ["sales", "operations"], ["marketing", "growth"], ["finance", "operations"], ["design", "product"],
];

const ENGINEER_FOCUS = [
  { pitch: "rust and infra, mostly schedulers and storage", industry: "infrastructure", stack: ["rust", "infra", "kubernetes"], skills: ["systems engineering", "infra"] },
  { pitch: "typescript and postgres, mostly billing and ledgers", industry: "fintech", stack: ["typescript", "postgres"], skills: ["backend engineering"] },
  { pitch: "python and ml, mostly speech and voice agents", industry: "vertical ai", stack: ["python", "ml"], skills: ["machine learning"] },
  { pitch: "ios apps with on-device models", industry: "consumer", stack: ["swift", "ml"], skills: ["mobile engineering", "machine learning"] },
  { pitch: "data pipelines and forecasting for messy operational data", industry: "logistics", stack: ["python", "postgres", "ml"], skills: ["data engineering", "machine learning"] },
  { pitch: "go services and kubernetes operators", industry: "infrastructure", stack: ["go", "kubernetes", "infra"], skills: ["infra", "backend engineering"] },
  { pitch: "frontends that make dense workflows fast", industry: "vertical ai", stack: ["typescript", "react"], skills: ["frontend engineering", "design"] },
  { pitch: "security tooling and detection pipelines", industry: "infrastructure", stack: ["python", "go", "security"], skills: ["security", "backend engineering"] },
  { pitch: "geospatial models from satellite and sensor data", industry: "climate", stack: ["python", "ml", "postgres"], skills: ["machine learning", "data engineering"] },
  { pitch: "document extraction and retrieval systems", industry: "healthcare", stack: ["python", "typescript", "ml"], skills: ["machine learning", "backend engineering"] },
  { pitch: "payments integrations and reconciliation jobs", industry: "fintech", stack: ["typescript", "python", "postgres"], skills: ["backend engineering"] },
];

const FOUNDER_PURPOSES: Purpose[][] = [["coffee"], ["hiring", "coffee"], ["cofounder", "coffee"], ["coffee", "cofounder"], ["hiring"], ["cofounder", "hiring"]];
const ENGINEER_PURPOSES: Purpose[][] = [["coffee"], ["hiring", "coffee"], ["cofounder", "coffee"], ["hiring"], ["coffee", "cofounder"]];

/** All 32 vibe answer sets come up equally often. */
function vibeLetters(index: number): string {
  const bits = (index * 7) % 32;
  return [16, 8, 4, 2, 1].map((bit) => (bits & bit ? "b" : "a")).join("");
}

/** Sunflower spiral: even coverage of a disc of `radiusKm` around the city centre. */
function place(centre: { lat: number; lng: number }, slot: number, radiusKm = 14): { lat: number; lng: number } {
  const r = radiusKm * Math.sqrt((slot + 0.5) / PER_CITY);
  const theta = slot * 2.399963;
  const lat = centre.lat + (r * Math.cos(theta)) / 111;
  const lng = centre.lng + (r * Math.sin(theta)) / (111 * Math.cos((centre.lat * Math.PI) / 180));
  return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 };
}

export function poolSenderKey(index: number): string {
  return `demo:pool:${String(index).padStart(3, "0")}`;
}

function build(index: number): Fixture {
  const cityIndex = Math.floor(index / PER_CITY);
  const slot = index % PER_CITY;
  const { city, ...centre } = CITIES[cityIndex];
  const base = {
    id: `00000000-0000-4000-9000-${index.toString(16).padStart(12, "0")}`,
    name: NAMES[index % NAMES.length],
    city,
    ...place(centre, slot),
    vibe: vibeLetters(index),
  };
  const n = Math.floor(index / 2);
  if (index % 2 === 0) {
    const audience = AUDIENCES[(n * 5 + cityIndex) % AUDIENCES.length];
    const technical = n % 2 === 0;
    return person({
      ...base,
      kind: "founder",
      purposes: FOUNDER_PURPOSES[n % FOUNDER_PURPOSES.length],
      pitch: `${PRODUCTS[(n * 4 + cityIndex) % PRODUCTS.length]} for ${audience.who}`,
      industry: audience.industry,
      hiring: n % 3 === 0,
      stack: FOUNDER_STACKS[n % FOUNDER_STACKS.length],
      skills: (technical ? TECHNICAL_SKILLS : NON_TECHNICAL_SKILLS)[Math.floor(n / 2) % 4],
    });
  }
  const focus = ENGINEER_FOCUS[(n + cityIndex) % ENGINEER_FOCUS.length];
  return person({ ...base, kind: "engineer", purposes: ENGINEER_PURPOSES[n % ENGINEER_PURPOSES.length], ...focus });
}

let cached: Fixture[] | null = null;

export function demoPool(): Fixture[] {
  cached ??= Array.from({ length: POOL_SIZE }, (_, index) => build(index));
  return cached;
}
