import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";
import { sameOrigin } from "@/lib/auth";
import { getStore } from "@/lib/db";
import { invite } from "@/lib/prospects";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** "Invite for coffee" on a map pin: `{to}` is the pin's id. Signed-in members only. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, message: "Refused." }, { status: 403 });
  const me = await currentUser();
  if (!me) return NextResponse.json({ ok: false, message: "Sign in first: text 'login' to Moka." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { to?: unknown } | null;
  const to = typeof body?.to === "string" ? body.to : "";
  if (!UUID.test(to)) return NextResponse.json({ ok: false, message: "That pin isn't there anymore." }, { status: 400 });
  try {
    const result = await invite(getStore(), me, to);
    // The email or text goes out after the answer, so the button never waits on a site or SMTP.
    if (result.background) waitUntil(result.background);
    return NextResponse.json({ ok: result.ok, message: result.message }, { status: result.ok ? 200 : 422 });
  } catch (error) {
    console.error("[invite] failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, message: "Something went wrong. Try again in a minute." }, { status: 503 });
  }
}
