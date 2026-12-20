import type { Metadata, Viewport } from "next";
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { MS_PROJECT_KEY } from "@/lib/config";
import { ThemeToggle } from "./components/ThemeToggle";
import "./globals.css";

const display = Fraunces({ subsets: ["latin"], variable: "--font-display", axes: ["SOFT", "opsz"] });
const sans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Moka: LinkedIn without the larp",
  description: "Text one number. Moka finds one founder or engineer near you worth a coffee, then opens a group chat with you both.",
};

export const viewport: Viewport = { themeColor: "#f4f2ed" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <ThemeToggle />
        {children}
        <Script id="theme-init" strategy="beforeInteractive">
          {`try { const saved = localStorage.getItem("moka-theme"); const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches; document.documentElement.dataset.theme = saved === "dark" || (saved !== "light" && systemDark) ? "dark" : "light"; document.querySelector('meta[name="theme-color"]')?.setAttribute("content", document.documentElement.dataset.theme === "dark" ? "#0c0b0a" : "#f4f2ed"); } catch { document.documentElement.dataset.theme = "light"; }`}
        </Script>
        {/* Merry Shipmas page-visit counter */}
        <Script src="https://app.merryshipmas.com/u.js" data-project={MS_PROJECT_KEY} strategy="afterInteractive" />
      </body>
    </html>
  );
}
