import { readRemoveToken, sameOrigin } from "@/lib/auth";
import { getStore } from "@/lib/db";
import { removeProspect } from "@/lib/prospects";

export const dynamic = "force-dynamic";

// The "remove me" link in an invite email. Plain HTML outside the app
// layout, like app/login/[token], so no third-party script sees the token.
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'",
};

type Context = { params: Promise<{ token: string }> };

function page(title: string, body: string, status: number): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title} · Moka</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0c0b0a; color: #f8dcb0;
    font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 440px; padding: 32px 24px; }
  img { display: block; border-radius: 14px; }
  h1 { margin: 20px 0 8px; font: 600 1.9rem/1.15 ui-serif, Georgia, serif; }
  p { margin: 0 0 22px; color: #c9b393; }
  button { min-height: 48px; padding: 0 22px; border: 0; border-radius: 999px; background: #ff6a13; color: #160a02;
    font: inherit; font-weight: 600; cursor: pointer; }
  button:focus-visible { outline: 2px solid #f8dcb0; outline-offset: 2px; }
</style>
</head>
<body><main><img src="/logo.png" alt="" width="56" height="56">${body}</main></body>
</html>`;
  return new Response(html, { status, headers: HEADERS });
}

const invalid = () => page("Link not valid", "<h1>That link isn't valid.</h1><p>Copy the whole link from the email and try again.</p>", 404);

/**
 * Opening the link only shows a button. Mail scanners open every link in
 * an email; if a GET removed the company, a scanner would do it unasked.
 */
export async function GET(_request: Request, { params }: Context) {
  const { token } = await params;
  if (!readRemoveToken(token)) return invalid();
  // The token passed the strict pattern in readRemoveToken, so it is safe in an attribute.
  return page(
    "Remove",
    `<h1>Remove your company from Moka?</h1>
<p>Your company comes off Moka's map, nobody can invite you again, and Moka never emails you again.</p>
<form method="post" action="/remove/${token}"><button type="submit">Remove us</button></form>`,
    200,
  );
}

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return new Response("Cross-site request refused.", { status: 403 });
  const { token } = await params;
  const prospectId = readRemoveToken(token);
  if (!prospectId) return invalid();
  try {
    if (!(await removeProspect(getStore(), prospectId))) return invalid();
  } catch (error) {
    console.error("[remove] failed:", error instanceof Error ? error.message : error);
    return page("Try again", "<h1>Something went wrong.</h1><p>Moka couldn't remove you just now. Please try the link again in a minute.</p>", 503);
  }
  return page("Removed", "<h1>Done. You're off Moka.</h1><p>Your company is off the map and Moka won't email you again.</p>", 200);
}
