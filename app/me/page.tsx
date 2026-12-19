import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { accountView } from "@/lib/account";
import { config } from "@/lib/config";
import { getStore } from "@/lib/db";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your Moka profile",
  robots: { index: false, follow: false },
};

const INTRO_LABEL = { answer: "needs your answer", waiting: "waiting", grouped: "group chat open" } as const;

export default async function MePage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const me = await accountView(getStore(), user);
  const number = config.linqFromNumber;

  return (
    <main className="card-page account-page">
      <header className="account-bar">
        <Link href="/" className="account-home" aria-label="Moka home">
          <Image src="/logo.png" alt="" width={36} height={36} className="vibe-logo" />
        </Link>
        <span className="account-who">Signed in as {me.signedInAs}</span>
        <form method="post" action="/logout">
          <button type="submit" className="ghost">
            Sign out
          </button>
        </form>
      </header>

      <p className="eyebrow">Your profile</p>
      <h1 className="account-title">{me.name ? `Hi, ${me.name}.` : "Hi there."}</h1>

      {!me.ready && (
        <p className="account-lede">
          You haven&apos;t finished setting up yet. Answer Moka&apos;s last text and you&apos;re in; it takes about two minutes.
        </p>
      )}

      {me.gaps.length > 0 && (
        <section className="panel account-panel" aria-labelledby="gaps-heading">
          <div className="panel-head">
            <h2 id="gaps-heading">Still to add</h2>
          </div>
          <ul className="account-gaps">
            {me.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel account-panel" aria-labelledby="about-heading">
        <div className="panel-head">
          <h2 id="about-heading">What Moka knows about you</h2>
          <Link href={me.cardPath} className="account-link">
            Your card
          </Link>
        </div>
        <dl className="vibe-facts">
          <div>
            <dt>You are</dt>
            <dd>
              {me.kind}
              {me.city ? `, ${me.city}` : ""}
            </dd>
          </div>
          {me.pitch && (
            <div>
              <dt>Working on</dt>
              <dd>{me.pitch}</dd>
            </div>
          )}
          {me.site && (
            <div>
              <dt>Site</dt>
              <dd>{me.site}</dd>
            </div>
          )}
          {me.after.length > 0 && (
            <div>
              <dt>Up for</dt>
              <dd>{me.after.join(", ")}</dd>
            </div>
          )}
          <div>
            <dt>Vibe check</dt>
            <dd>{me.archetype ? `${me.archetype}: ${me.summary}` : "Not taken yet. Text Moka 'vibe check'."}</dd>
          </div>
        </dl>
        <p className="vibe-hint">
          Something off? Text Moka, for example &ldquo;I moved to Oakland&rdquo; or &ldquo;my site is example.com&rdquo;.
        </p>
      </section>

      <section className="panel account-panel" aria-labelledby="intros-heading">
        <div className="panel-head">
          <h2 id="intros-heading">Your intros</h2>
        </div>
        {me.intros.length === 0 ? (
          <p className="empty">
            Nothing in motion. Text Moka &ldquo;coffee with a founder this week&rdquo; and it will find someone.
          </p>
        ) : (
          <ul className="account-intros">
            {me.intros.map((intro) => (
              <li key={intro.id}>
                <span className={`status status-${intro.state === "waiting" ? "running" : "done"}`}>{INTRO_LABEL[intro.state]}</span>
                {intro.text}
              </li>
            ))}
          </ul>
        )}
        {number && (
          <a className="cta" href={`sms:${number}`}>
            Text Moka
          </a>
        )}
      </section>
    </main>
  );
}
