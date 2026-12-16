// Runs INSIDE a Luxor sandbox. Reads companies.json (written by the
// launcher, already filtered to one city), visits each company's site and
// posts the page text in batches to /api/ingest/startups.
// Env: CITY, RUN_ID, INGEST_URL, INGEST_TOKEN.

import { readFile } from "node:fs/promises";

const { CITY, RUN_ID, INGEST_URL, INGEST_TOKEN } = process.env;
const MAX_TEXT = 4000;
const BATCH = 5;

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function makeReader() {
  try {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ args: ["--no-sandbox"] });
    const page = await browser.newPage({ userAgent: "MokaBot/0.1 (+startup map)" });
    return {
      engine: "playwright",
      async read(url) {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
        return page.evaluate(() => document.body?.innerText ?? "");
      },
      close: () => browser.close(),
    };
  } catch (error) {
    console.log(`playwright unavailable (${error.message}), using fetch`);
    return {
      engine: "fetch",
      async read(url) {
        const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "MokaBot/0.1" } });
        return htmlToText(await response.text());
      },
      close: async () => {},
    };
  }
}

async function post(body) {
  const response = await fetch(INGEST_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${INGEST_TOKEN}` },
    body: JSON.stringify({ run_id: RUN_ID, city: CITY, ...body }),
    signal: AbortSignal.timeout(60_000),
  });
  console.log(`posted ${body.companies.length} companies: ${response.status}`);
}

async function main() {
  if (!CITY || !RUN_ID || !INGEST_URL || !INGEST_TOKEN) throw new Error("missing env");
  const companies = JSON.parse(await readFile("companies.json", "utf8"));
  const reader = await makeReader();
  let batch = [];
  let visited = 0;
  try {
    for (const company of companies) {
      const url = /^https?:\/\//.test(company.url) ? company.url : `https://${company.url}`;
      let text = "";
      try {
        text = (await reader.read(url)).replace(/\s+/g, " ").slice(0, MAX_TEXT);
        visited++;
      } catch (error) {
        console.log(`skip ${url}: ${error.message}`);
      }
      batch.push({ ...company, url, text });
      if (batch.length >= BATCH) {
        await post({ engine: reader.engine, companies: batch });
        batch = [];
      }
    }
    if (batch.length) await post({ engine: reader.engine, companies: batch });
  } finally {
    await reader.close();
  }
  console.log(`done: visited ${visited} of ${companies.length}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
