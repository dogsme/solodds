import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME, APP_TAGLINE } from "@/lib/config";
import "./globals.css";

export const metadata: Metadata = {
  title: `${APP_NAME} — ${APP_TAGLINE}`,
  description:
    "Binary prediction markets on the Predict pm-AMM (Solana devnet). One-tap trading with the built-in demo account.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">
            {APP_NAME}
          </Link>
          <span className="tagline">{APP_TAGLINE}</span>
          <Link href="/create" className="tagline">
            Create a market
          </Link>
          <Link href="/traction" className="tagline">
            Traction
          </Link>
          <span className="devnet-badge">devnet — play money</span>
        </header>
        <main className="container">{children}</main>
        <footer className="site-footer">
          Markets are real pm-AMM markets on Solana devnet. Prices are read
          from on-chain reserves (accrual-aware). Devnet tokens have no value.
        </footer>
      </body>
    </html>
  );
}
