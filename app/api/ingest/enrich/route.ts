import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { checkIngestToken, processEnrich, type EnrichPayload } from "@/lib/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Called from inside the Luxor sandbox by luxor/enrich.mjs. */
export async function POST(request: Request) {
  if (!checkIngestToken(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  let payload: EnrichPayload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  if (typeof payload.run_id !== "string") return NextResponse.json({ error: "run_id required" }, { status: 400 });
  waitUntil(processEnrich(getStore(), payload).catch((error) => console.error("[ingest/enrich] failed:", error)));
  return NextResponse.json({ ok: true });
}
