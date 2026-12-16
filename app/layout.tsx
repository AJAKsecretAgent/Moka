import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Moka",
  description: "LinkedIn without the larp. Text one number, get one coffee chat worth having.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
