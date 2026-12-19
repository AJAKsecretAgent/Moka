import { NextResponse } from "next/server";
import { sameOrigin, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Sign out: clears the session cookie on this device. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response("Cross-site request refused.", { status: 403 });
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(), maxAge: 0 });
  return response;
}
