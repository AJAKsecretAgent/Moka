import Image from "next/image";
import Link from "next/link";
import { config } from "@/lib/config";
import { getStore, type MapPoint, type MemberStats } from "@/lib/db";
import { currentUserId } from "@/lib/session";
import type { LuxorRun } from "@/lib/types";
import { AutoRefresh } from "./components/AutoRefresh";
import { MapView } from "./components/MapView";
import { Tester } from "./components/Tester";

export const dynamic = "force-dynamic";

const DEFAULT_REPO = "https://github.com/AJAKsecretAgent/Moka";

async function loadData(): Promise<{ runs: LuxorRun[]; points: MapPoint[]; stats: MemberStats | null; error: boolean }> {
  try {
    const store = getStore();
    const [runs, points, stats] = await Promise.all([
      store.recentRuns(8),
      store.mapPoints(),
      // The map still loads if the count fails.
      store.memberStats().catch((error) => {
        console.error("[page] member count failed:", error instanceof Error ? error.message : error);
        return null;
      }),
    ]);
    return { runs, points, stats, error: false };
  } catch (error) {
    console.error("[page] data load failed:", error instanceof Error ? error.message : error);
    return { runs: [], points: [], stats: null, error: true };
  }
}

function ago(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86_400)}d ago`;
}

/** Members the map cannot show, and why: "3 still setting up, 2 without a place yet". */
function offMap(stats: MemberStats | null): string | null {
  if (!stats) return null;
  const parts = [
    stats.settingUp ? `${stats.settingUp} still setting up` : null,
    stats.noPlace ? `${stats.noPlace} without a place yet` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function pagesOf(run: LuxorRun): number | null {
  const pages = (run.output as { pages?: unknown } | null)?.pages;
  if (Array.isArray(pages)) return pages.length;
  const companies = (run.output as { companies?: unknown } | null)?.companies;
  return typeof companies === "number" ? companies : null;
}

function runTarget(run: LuxorRun): string {
  const input = (run.input ?? {}) as { url?: string; city?: string };
  if (run.kind === "directory") return input.city ?? "directory";
  try {
    return input.url ? new URL(input.url).hostname.replace(/^www\./, "") : "site";
  } catch {
    return "site";
  }
}

export default async function Home() {
  const [{ runs, points, stats, error }, signedIn] = await Promise.all([loadData(), currentUserId()]);
  const number = config.linqFromNumber;
  const repo = config.repoUrl ?? DEFAULT_REPO;
  const shelled = config.shelledShareUrl;
  const startups = points.filter((point) => point.kind === "startup").length;
  // Everyone who texted counts as a member, with or without a site or a place.
  const members = stats?.members ?? points.filter((point) => point.kind === "user").length;
  const hidden = offMap(stats);
  const demos = points.filter((point) => point.kind === "demo").length;

  return (
    <main className="page">
      <AutoRefresh seconds={10} />

      <nav className="topnav" aria-label="Account">
        {signedIn ? <Link href="/me">Your profile</Link> : <Link href="/login">Sign in</Link>}
      </nav>

      <header className="hero">
        <Image src="/logo.png" alt="" width={84} height={84} priority className="hero-logo" />
        <div className="hero-copy">
          <p className="eyebrow">Moka · iMessage</p>
          <h1>
            LinkedIn without <em>the larp.</em>
          </h1>
          <p className="lede">
            Text one number. Moka finds one person nearby worth a coffee (founder, engineer, designer, anyone building) and
            opens a group chat with you both, with a poll for where to meet. No profile, no app, no resumes, no website needed.
          </p>
          <div className="cta-row">
            {number ? (
              <a className="cta" href={`sms:${number}?&body=START`}>
                Text START
              </a>
            ) : (
              <span className="cta cta-off" aria-disabled>
                iMessage line not live yet
              </span>
            )}
            <a className="cta cta-alt" href="#try">
              Try it in your browser
            </a>
            <span className="cta-note">{number ? "Text START opens Messages. No phone handy? Try it right here." : "No phone needed."}</span>
          </div>
        </div>
      </header>

      <ol className="steps" aria-label="How it works">
        <li>
          <span>01</span>Say what you do (founder, engineer, designer, anything) and what you&apos;re after.
        </li>
        <li>
          <span>02</span>Send your neighborhood. Got a site? Add it and a Luxor sandbox reads it. No site is fine.
        </li>
        <li>
          <span>03</span>Ask for “coffee with a founder this week”. Get one person, one reason.
        </li>
        <li>
          <span>04</span>Both say yes, and a group chat opens with an intro and a poll of 3 spots.
        </li>
      </ol>

      <section className="grid">
        <div className="col" id="try">
          <h2>Try it here</h2>
          <Tester />
        </div>

        <div className="col">
          <div className="panel">
            <div className="panel-head">
              <h2>Nearby</h2>
              <span className="meta">
                {startups} startups · {members} members{demos ? ` · ${demos} demo` : ""} · ~1 km precision
              </span>
            </div>
            <MapView points={points} />
            {hidden && <p className="map-note">Not on the map: {hidden}. They&apos;re counted, and show up once they share a place.</p>}
            <div className="legend" aria-hidden>
              <span><i className="dot dot-user" />member</span>
              <span><i className="dot dot-demo" />demo profile</span>
              <span><i className="dot dot-startup" />startup</span>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h2>Live Luxor runs</h2>
              <span className="meta live">
                <i aria-hidden />
                refreshes every 10s
              </span>
            </div>
            {error && <p className="empty">The database is not reachable right now.</p>}
            {!error && runs.length === 0 && (
              <p className="empty">No sandbox runs yet. Onboard with a site in the tester (or over iMessage) to start one.</p>
            )}
            {runs.length > 0 && (
              <table className="runs">
                <thead>
                  <tr>
                    <th>kind</th>
                    <th>target</th>
                    <th>status</th>
                    <th className="num">pages</th>
                    <th className="num">time</th>
                    <th>sandbox</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run) => (
                    <tr key={run.id}>
                      <td>{run.kind}</td>
                      <td className="target">{runTarget(run)}</td>
                      <td>
                        <span className={`status status-${run.status}`}>{run.status}</span>
                      </td>
                      <td className="num">{pagesOf(run) ?? "–"}</td>
                      <td className="num">{run.duration_ms ? `${(run.duration_ms / 1000).toFixed(1)}s` : ago(run.started_at)}</td>
                      <td className="mono">{run.sandbox_id ? run.sandbox_id.slice(0, 10) : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      <footer className="foot">
        <div>
          <strong>Moka</strong> is a Merry Shipmas 2026 entry for the Linq challenge, with Luxor Agent Cloud and Shelled AI.
        </div>
        <nav aria-label="Proof and source">
          <a href={repo}>Source</a>
          <a href={`${repo}/blob/main/proof/shelled.md`}>Shelled proof</a>
          {shelled && <a href={shelled}>Shelled session</a>}
          <a href={`${repo}/blob/main/proof/luxor.md`}>Luxor proof</a>
          <a href="/api/health">Health</a>
          <a href="/api/turns">Redacted turns</a>
        </nav>
      </footer>
    </main>
  );
}
