"use client";

import { useState } from "react";

// Share link for a market (Day 4): the canonical /market/<id> URL on
// this deployment's own origin — no external shorteners or services.
// The creator-fee share (50% of the 2% swap fee, paid to the market's
// creator by the program) is the honest reason to share, and the market
// page says so.

export default function ShareButton({ marketId }: { marketId: string }) {
  const [copied, setCopied] = useState(false);
  const path = `/market/${marketId}`;

  async function copy() {
    const url = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (permissions/insecure context): select the
      // visible path text is overkill — just show the full URL instead.
      setCopied(false);
      window.prompt("Copy this market link:", url);
    }
  }

  return (
    <div className="share-row">
      <button type="button" className="btn" onClick={copy}>
        {copied ? "Link copied ✓" : "Copy share link"}
      </button>
      <span className="share-path">{path}</span>
    </div>
  );
}
