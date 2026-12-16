import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { cardView, userIdFromCardToken } from "@/lib/card";
import { config } from "@/lib/config";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

async function load(token: string) {
  const id = userIdFromCardToken(token);
  if (!id) return null;
  try {
    const user = await getStore().getUser(id);
    return user ? cardView(user) : null;
  } catch (error) {
    console.error("[card] load failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const card = await load((await params).token);
  const who = card?.name ?? `A Moka ${card?.kind.toLowerCase() ?? "builder"}`;
  const title = card?.archetype ? `${who}: ${card.archetype}` : `${who} on Moka`;
  return {
    title,
    description: card?.summary ?? "Moka pairs founders and engineers nearby for coffee, by text.",
    robots: { index: false, follow: false },
  };
}

export default async function CardPage({ params }: Props) {
  const card = await load((await params).token);
  if (!card) notFound();
  const number = config.linqFromNumber;
  const who = card.name ?? `A Moka ${card.kind.toLowerCase()}`;

  return (
    <main className="card-page">
      <article className="vibe-card" aria-label={`${who}'s Moka card`}>
        <header className="vibe-head">
          <Image src="/logo.png" alt="" width={36} height={36} className="vibe-logo" />
          <span className="vibe-brand">Moka card</span>
        </header>

        <p className="vibe-who">
          {who} · {card.kind}
          {card.city ? ` · ${card.city}` : ""}
        </p>
        <h1 className="vibe-archetype">{card.archetype ?? "No vibe check yet"}</h1>
        {card.summary && <p className="vibe-summary">{card.summary}</p>}

        <ul className="vibe-bars" aria-label="Vibe check answers">
          {card.bars.map((bar) => (
            <li key={bar.left} className="vibe-bar">
              <span className={bar.value === 0 ? "vibe-end on" : "vibe-end"}>{bar.left}</span>
              <span className="vibe-track" aria-hidden>
                {bar.value !== null && <span className="vibe-dot" style={{ left: bar.value === 0 ? "0%" : "100%" }} />}
              </span>
              <span className={bar.value === 1 ? "vibe-end on right" : "vibe-end right"}>{bar.right}</span>
              <span className="sr-only">{bar.value === null ? "skipped" : bar.value === 0 ? bar.left : bar.right}</span>
            </li>
          ))}
        </ul>

        {(card.pitch || card.after.length > 0) && (
          <dl className="vibe-facts">
            {card.pitch && (
              <div>
                <dt>Working on</dt>
                <dd>{card.pitch}</dd>
              </div>
            )}
            {card.after.length > 0 && (
              <div>
                <dt>Up for</dt>
                <dd>{card.after.join(", ")}</dd>
              </div>
            )}
          </dl>
        )}
      </article>

      <section className="vibe-actions">
        {!card.tookTest && <p className="vibe-hint">Text Moka &ldquo;vibe check&rdquo; to take the 5-question test.</p>}
        <p className="vibe-hint">Moka pairs founders and engineers nearby for coffee, all by text. No app, no login.</p>
        {number && (
          <a className="cta" href={`sms:${number}?&body=START`}>
            Get your own card: text START
          </a>
        )}
      </section>
    </main>
  );
}
