import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { checkIngestToken, processStartups, type StartupsPayload } from "@/lib/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Called from inside the Luxor sandbox by luxor/directory.mjs, one batch at a time. */
export async function POST(request: Request) {
  if (!checkIngestToken(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  let payload: StartupsPayload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  if (!Array.isArray(payload.companies)) return NextResponse.json({ error: "companies required" }, { status: 400 });
  waitUntil(processStartups(getStore(), payload).catch((error) => console.error("[ingest/startups] failed:", error)));
  return NextResponse.json({ ok: true, received: payload.companies.length });
}
