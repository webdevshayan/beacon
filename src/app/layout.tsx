import type { Metadata } from "next";
import { APP_URL } from "@/lib/env";
import "./globals.css";

export const metadata: Metadata = {
  // metadataBase resolves relative OG/twitter image URLs to absolute ones
  // (silences the Next build warning; review SEO fix 2026-12-31).
  metadataBase: new URL(APP_URL),
  title: {
    default: "Beacon — AI-search share of voice",
    template: "%s",
  },
  description:
    "Beacon audits how often AI search answers cite your domain vs competitors, with history, public reports, and hard cost guardrails.",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "Beacon",
    title: "Beacon — AI-search share of voice",
    description:
      "Beacon audits how often AI search answers cite your domain vs competitors, with history, public reports, and hard cost guardrails.",
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: "Beacon — AI-search share of voice",
    description: "Measure how often AI search cites your domain vs competitors — with hard cost guardrails.",
  },
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
