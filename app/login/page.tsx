import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authConfigured } from "@/lib/auth";
import { config } from "@/lib/config";
import { currentUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in · Moka",
  description: "Sign in to Moka by text. No password.",
};

export default async function LoginPage() {
  if (await currentUserId()) redirect("/me");
  const number = config.linqFromNumber;
  const live = Boolean(number) && authConfigured();

  return (
    <main className="card-page account-page">
      <Link href="/" className="account-home" aria-label="Moka home">
        <Image src="/logo.png" alt="" width={44} height={44} className="vibe-logo" />
      </Link>
      <p className="eyebrow">Sign in</p>
      <h1 className="account-title">No password. Just text Moka.</h1>
      <p className="account-lede">
        Moka knows you by the phone you text from, so that is how you sign in. Text <strong>login</strong> and Moka replies with a
        link that signs you in here.
      </p>

      <ol className="account-steps">
        <li>
          Text <strong>login</strong> to Moka from your phone.
        </li>
        <li>Open the link Moka sends back. It works once and lasts 15 minutes.</li>
        <li>Press Sign in. This device stays signed in for 30 days.</li>
      </ol>

      <div className="cta-row">
        {live ? (
          <a className="cta" href={`sms:${number}?&body=login`}>
            Text login
          </a>
        ) : (
          <span className="cta cta-off" aria-disabled>
            Sign-in by text is not live yet
          </span>
        )}
        <span className="cta-note">{live ? "Opens Messages with login filled in." : "Try it in the browser tester on the home page."}</span>
      </div>

      <p className="vibe-hint account-foot">
        New here? Text START first, or finish the <Link href="/">browser tester</Link> and type login there to see how it works.
      </p>
    </main>
  );
}
