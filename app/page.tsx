import Image from "next/image";

// Scaffold page. The companion page in PLAN section 7 (START button, browser
// tester, map, Luxor runs, proof links) replaces this. See HANDOFF.md step 7.
export default function Home() {
  return (
    <main className="shell">
      <Image src="/logo.png" alt="Moka" width={160} height={160} priority />
      <h1>Moka</h1>
      <p className="accent">LinkedIn without the larp.</p>
      <p>The build is in progress. This page is a scaffold, and the companion page is not built yet.</p>
    </main>
  );
}
