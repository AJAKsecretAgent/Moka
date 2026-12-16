// Luxor Agent Cloud jobs (PLAN section 9). The sandbox reads pages and posts
// the text back to /api/ingest/*; the LLM call happens on our side, so the
// OpenAI key never enters the sandbox.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { LuxorSandbox, type Session } from "@luxorai/sandbox";
import { config } from "./config";
import type { Store } from "./db";
import type { LuxorRun, User } from "./types";

export const GUEST_DIR = "/home/tenki";
export const ENRICH_MAX_MS = 5 * 60 * 1000;

let client: LuxorSandbox | null = null;
function luxor(): LuxorSandbox {
  if (!config.luxorAuthToken) throw new Error("LUXOR_AUTH_TOKEN is not set");
  client ??= new LuxorSandbox();
  return client;
}

async function script(name: "enrich.mjs" | "directory.mjs"): Promise<string> {
  return readFile(path.join(process.cwd(), "luxor", name), "utf8");
}

export function hostOf(url: string): string | null {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Exact host, the apex and any subdomain of it. Wildcards never match the apex, so list both. */
export function domainRules(url: string): string[] {
  const host = hostOf(url);
  if (!host) return [];
  const apex = host.replace(/^www\./, "");
  return [...new Set([host, apex, `**.${apex}`])];
}

function baseOptions() {
  return {
    cpuCores: 2,
    memoryMb: 4096,
    ...(config.luxorImage ? { image: config.luxorImage } : {}),
  };
}

/**
 * Starts the enrich job for a user's site and returns without waiting:
 * the script runs detached, posts to /api/ingest/enrich, and that route
 * closes the sandbox. Backstops: maxDurationMs, the stale-run check on the
 * user's next text, and the daily cron.
 */
export async function startEnrichJob(store: Store, user: Pick<User, "id" | "url">): Promise<LuxorRun> {
  if (!user.url) throw new Error("user has no url");
  const appUrl = config.appUrl!;
  const run = await store.createRun({ kind: "enrich", user_id: user.id, input: { url: user.url } });
  let session: Session | null = null;
  try {
    session = await luxor().create({
      ...baseOptions(),
      name: `moka-enrich-${run.id.slice(0, 8)}`,
      allowDomains: [...domainRules(user.url), hostOf(appUrl)!],
      maxDurationMs: ENRICH_MAX_MS,
      metadata: { app: "moka", kind: "enrich", run: run.id },
    });
    await store.updateRun(run.id, {
      sandbox_id: session.id,
      status: "running",
      input: { url: user.url, network_mode: session.networkMode },
    });
    await session.writeFile(`${GUEST_DIR}/enrich.mjs`, await script("enrich.mjs"));
    // Detach: the command returns once stdout and stderr hit EOF, so redirect both.
    // Inputs travel as env vars, never argv or the shell string.
    await session.exec(["sh", "-c", `cd ${GUEST_DIR} && nohup node enrich.mjs >${GUEST_DIR}/enrich.log 2>&1 &`], {
      cwd: GUEST_DIR,
      timeoutMs: 20_000,
      env: {
        ENRICH_URL: user.url,
        RUN_ID: run.id,
        INGEST_URL: `${appUrl}/api/ingest/enrich`,
        INGEST_TOKEN: config.ingestToken!,
      },
    });
    session.release();
    return (await store.getRun(run.id)) ?? run;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await store.updateRun(run.id, { status: "failed", error: message.slice(0, 500), finished_at: new Date().toISOString() });
    if (session) await session.close().catch(() => undefined);
    throw error;
  }
}

/** Terminates a sandbox by id. Never throws: it may already be gone. */
export async function terminateSandbox(sandboxId: string | null): Promise<void> {
  if (!sandboxId || !config.luxorAuthToken) return;
  try {
    const session = await luxor().get(sandboxId);
    await session.close();
  } catch (error) {
    console.warn("[luxor] terminate failed:", error instanceof Error ? error.message : error);
  }
}

export type DirectoryCompany = {
  name: string;
  url: string;
  yc_batch: string | null;
  one_liner: string | null;
  hiring: boolean | null;
};

/**
 * Directory job, run from the CLI (scripts/luxor-directory.ts): one sandbox
 * visits each company site and posts batches to /api/ingest/startups. This
 * waits for the script and always closes the sandbox.
 */
export async function runDirectoryJob(
  store: Store,
  city: string,
  companies: DirectoryCompany[],
  log: (line: string) => void = console.log,
): Promise<LuxorRun> {
  const appUrl = config.appUrl!;
  const run = await store.createRun({ kind: "directory", user_id: null, input: { city, companies: companies.length } });
  const started = Date.now();
  let session: Session | null = null;
  try {
    const domains = companies.flatMap((company) => domainRules(company.url));
    session = await luxor().create({
      ...baseOptions(),
      name: `moka-directory-${run.id.slice(0, 8)}`,
      allowDomains: [...new Set([...domains, hostOf(appUrl)!])],
      maxDurationMs: 20 * 60 * 1000,
      metadata: { app: "moka", kind: "directory", run: run.id },
    });
    log(`sandbox ${session.id} (network ${session.networkMode})`);
    await store.updateRun(run.id, {
      sandbox_id: session.id,
      status: "running",
      input: { city, companies: companies.length, network_mode: session.networkMode },
    });
    await session.writeFile(`${GUEST_DIR}/directory.mjs`, await script("directory.mjs"));
    await session.writeFile(`${GUEST_DIR}/companies.json`, JSON.stringify(companies));
    const result = await session.exec(["node", "directory.mjs"], {
      cwd: GUEST_DIR,
      timeoutMs: 15 * 60 * 1000,
      env: {
        CITY: city,
        RUN_ID: run.id,
        INGEST_URL: `${appUrl}/api/ingest/startups`,
        INGEST_TOKEN: config.ingestToken!,
      },
      onOutput: (output) => {
        const text = new TextDecoder().decode(output.data);
        if (text.trim()) log(text.trimEnd());
      },
    });
    const ok = result.status === "SUCCEEDED" && result.exitCode === 0;
    const current = await store.getRun(run.id);
    return store.updateRun(run.id, {
      status: ok ? "done" : "failed",
      error: ok ? null : `exit ${result.exitCode} (${result.status})`,
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - started,
      output: current?.output ?? null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return store.updateRun(run.id, {
      status: "failed",
      error: message.slice(0, 500),
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - started,
    });
  } finally {
    if (session) await session.close().catch(() => undefined);
  }
}
