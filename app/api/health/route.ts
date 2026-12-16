import { NextResponse } from "next/server";
import { config, luxorConfigured, openaiConfigured, supabaseConfigured } from "@/lib/config";
import { getStore } from "@/lib/db";
import { linqReachable } from "@/lib/linq";

export const dynamic = "force-dynamic";

// Cache the Linq check for a minute so the public endpoint cannot be used to hammer Linq.
let linqCache: { at: number; ok: boolean } | null = null;
async function linqOk(): Promise<boolean> {
  if (linqCache && Date.now() - linqCache.at < 60_000) return linqCache.ok;
  const ok = await linqReachable();
  linqCache = { at: Date.now(), ok };
  return ok;
}

export async function GET() {
  const store = getStore();
  let db = false;
  let budget = { sentToday: 0, sentTotal: 0 };
  try {
    budget = await store.budgetTotals();
    db = supabaseConfigured();
  } catch (error) {
    console.error("[health] db check failed:", error instanceof Error ? error.message : error);
  }
  return NextResponse.json({
    ok: true,
    db,
    store: store.kind,
    linq: await linqOk(),
    luxor: luxorConfigured(),
    openai: openaiConfigured(),
    groupMode: config.linqGroupMode,
    budget: { mode: config.linqBudgetMode, sentToday: budget.sentToday, sentTotal: budget.sentTotal, cap: config.linqBudgetCap },
    version: config.version,
  });
}
