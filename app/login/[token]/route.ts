import { NextResponse } from "next/server";
import { readLoginToken, redeemLoginToken, sameOrigin, SESSION_COOKIE, sessionCookieOptions, sessionToken } from "@/lib/auth";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ token: string }> };

// This page is plain HTML on purpose, outside the app layout: the link in
// the address bar is a credential, so nothing third-party (the page-visit
// counter in app/layout.tsx) may load here and see it.
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'",
};

function page(title: string, body: string, status: number): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0c0b0a">
<meta name="robots" content="noindex, nofollow">
<title>${title} · Moka</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0c0b0a; color: #f8dcb0;
    font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 420px; padding: 32px 24px; }
  img { display: block; border-radius: 14px; }
  h1 { margin: 20px 0 8px; font: 600 1.9rem/1.15 ui-serif, Georgia, serif; }
  p { margin: 0 0 22px; color: #c9b393; }
  button, a.cta { display: inline-flex; align-items: center; min-height: 48px; padding: 0 22px; border: 0; border-radius: 999px;
    background: #ff6a13; color: #160a02; font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
  button:focus-visible, a.cta:focus-visible { outline: 2px solid #f8dcb0; outline-offset: 2px; }
</style>
</head>
<body><main><img src="/logo.png" alt="" width="56" height="56">${body}</main></body>
</html>`;
  return new Response(html, { status, headers: HEADERS });
}

function expired(): Response {
  return page(
    "Link expired",
    `<h1>That link has expired.</h1>
<p>Sign-in links work once and last 15 minutes. Text <strong>login</strong> to Moka for a fresh one.</p>
<a class="cta" href="/login">Get a new link</a>`,
    410,
  );
}

/**
 * Opening the link only shows a button. Message apps and link scanners
 * fetch links to build previews; if a GET signed people in, a preview
 * would use the link up before its owner could.
 */
export async function GET(_request: Request, { params }: Context) {
  const { token } = await params;
  if (!readLoginToken(token)) return expired();
  // The token passed the strict pattern in readLoginToken, so it is safe to place in an attribute.
  return page(
    "Sign in",
    `<h1>Sign in to Moka</h1>
<p>You asked for this link by text. Press the button to finish signing in on this device.</p>
<form method="post" action="/login/${token}"><button type="submit">Sign in</button></form>`,
    200,
  );
}

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return new Response("Cross-site request refused.", { status: 403 });
  const { token } = await params;
  let userId: string | null;
  try {
    const store = getStore();
    userId = await redeemLoginToken(store, token);
    // The account can have been removed since the link was sent.
    if (userId && !(await store.getUser(userId))) userId = null;
  } catch (error) {
    console.error("[login] redeem failed:", error instanceof Error ? error.message : error);
    return page("Try again", `<h1>Something went wrong.</h1><p>Moka couldn't sign you in just now. Text <strong>login</strong> for a new link in a minute.</p>`, 503);
  }
  const session = userId ? sessionToken(userId) : null;
  if (!session) return expired();

  const response = NextResponse.redirect(new URL("/me", request.url), 303);
  response.cookies.set(SESSION_COOKIE, session, sessionCookieOptions());
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
