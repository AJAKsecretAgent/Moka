import type { Metadata, Viewport } from "next";
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { MS_PROJECT_KEY } from "@/lib/config";
import "./globals.css";

const display = Fraunces({ subsets: ["latin"], variable: "--font-display", axes: ["SOFT", "opsz"] });
const sans = Geist({ subsets: ["latin"], variable: "--font-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Moka: LinkedIn without the larp",
  description: "Text one number. Moka finds one founder or engineer near you worth a coffee, then opens a group chat with you both.",
};

export const viewport: Viewport = { themeColor: "#0c0b0a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        {children}
        {/* Merry Shipmas page-visit counter */}
        <Script src="https://app.merryshipmas.com/u.js" data-project={MS_PROJECT_KEY} strategy="afterInteractive" />
      </body>
    </html>
  );
}
