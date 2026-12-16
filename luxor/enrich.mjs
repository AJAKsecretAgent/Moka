// Runs INSIDE a Luxor sandbox. Reads one site (plus up to 3 same-domain
// about/team/careers/jobs pages) and posts the text to /api/ingest/enrich.
// Inputs come from env: ENRICH_URL, RUN_ID, INGEST_URL, INGEST_TOKEN.
// Uses Playwright + Chromium when the image has them, otherwise plain fetch.

const { ENRICH_URL, RUN_ID, INGEST_URL, INGEST_TOKEN } = process.env;
const MAX_TEXT = 20_000;
const MAX_EXTRA_PAGES = 3;
const LINK_PATTERN = /about|team|careers|jobs/i;
const started = Date.now();

async function post(body) {
  const response = await fetch(INGEST_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${INGEST_TOKEN}` },
    body: JSON.stringify({ run_id: RUN_ID, duration_ms: Date.now() - started, ...body }),
    signal: AbortSignal.timeout(15_000),
  });
  console.log(`ingest responded ${response.status}`);
}

function normalize(url) {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function sameSite(a, b) {
  const strip = (host) => host.replace(/^www\./, "");
  return strip(new URL(a).hostname) === strip(new URL(b).hostname);
}

function pickLinks(base, hrefs) {
  const seen = new Set();
  const out = [];
  for (const href of hrefs) {
    try {
      const url = new URL(href, base);
      url.hash = "";
      if (!/^https?:$/.test(url.protocol) || !sameSite(base, url.href) || !LINK_PATTERN.test(url.pathname)) continue;
      if (seen.has(url.href) || url.href === base) continue;
      seen.add(url.href);
      out.push(url.href);
    } catch {
      // ignore bad hrefs
    }
    if (out.length >= MAX_EXTRA_PAGES) break;
  }
  return out;
}

async function withPlaywright(start) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ userAgent: "MokaBot/0.1 (+profile builder)" });
    const read = async (url) => {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 });
      await page.waitForTimeout(800);
      return page.evaluate(() => ({
        url: location.href,
        title: document.title,
        description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "",
        text: document.body?.innerText ?? "",
        hrefs: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")),
      }));
    };
    const first = await read(start);
    const pages = [first];
    for (const link of pickLinks(first.url, first.hrefs)) {
      try {
        pages.push(await read(link));
      } catch (error) {
        console.log(`skip ${link}: ${error.message}`);
      }
    }
    return pages;
  } finally {
    await browser.close();
  }
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

async function withFetch(start) {
  const read = async (url) => {
    const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "MokaBot/0.1" } });
    const html = await response.text();
    return {
      url: response.url || url,
      title: html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "",
      description: html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1] ?? "",
      text: htmlToText(html),
      hrefs: [...html.matchAll(/href=["']([^"']+)["']/gi)].map((match) => match[1]),
    };
  };
  const first = await read(start);
  const pages = [first];
  for (const link of pickLinks(first.url, first.hrefs)) {
    try {
      pages.push(await read(link));
    } catch (error) {
      console.log(`skip ${link}: ${error.message}`);
    }
  }
  return pages;
}

async function main() {
  if (!ENRICH_URL || !RUN_ID || !INGEST_URL || !INGEST_TOKEN) throw new Error("missing env");
  const start = normalize(ENRICH_URL);
  let pages;
  let engine = "playwright";
  try {
    pages = await withPlaywright(start);
  } catch (error) {
    console.log(`playwright unavailable or failed (${error.message}), falling back to fetch`);
    engine = "fetch";
    pages = await withFetch(start);
  }
  let text = "";
  for (const page of pages) {
    text += `\n\n## ${page.url}\n${page.text}`;
    if (text.length >= MAX_TEXT) break;
  }
  await post({
    ok: true,
    url: start,
    engine,
    title: pages[0]?.title ?? "",
    description: pages[0]?.description ?? "",
    pages: pages.map((page) => page.url),
    text: text.slice(0, MAX_TEXT),
  });
}

main().catch(async (error) => {
  console.error(error);
  try {
    await post({ ok: false, error: String(error?.message ?? error).slice(0, 300) });
  } finally {
    process.exit(1);
  }
});
