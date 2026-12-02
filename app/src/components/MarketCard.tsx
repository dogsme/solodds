import Link from "next/link";
import type { MarketSummary } from "@/lib/markets";

export function formatEnd(endTs: number): string {
  return new Date(endTs * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/** Format a whole-token amount (mUSDC) with thousands separators. */
export function formatAmount(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function timeLeft(endTs: number, now: number): string {
  const secs = endTs - now;
  if (secs <= 0) return "ended";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h left`;
  if (h >= 1) return `${h}h ${m}m left`;
  if (m >= 1) return `${m}m left`;
  return `${secs}s left`;
}

export function StatusBadge({ market }: { market: MarketSummary }) {
  if (market.status === "resolved") {
    return (
      <span className="status status-resolved">
        Resolved {market.winningSide === 1 ? "YES" : "NO"}
      </span>
    );
  }
  if (market.status === "ended") {
    return <span className="status status-ended">Ended</span>;
  }
  return <span className="status status-live">Live</span>;
}

export default function MarketCard({
  market,
  now,
}: {
  market: MarketSummary;
  now: number;
}) {
  const yesPct =
    market.yesPrice === null ? "—" : `${(market.yesPrice * 100).toFixed(1)}%`;
  return (
    <Link href={`/market/${market.marketId}`} className="market-card">
      <h2>{market.question}</h2>
      <div className="card-row">
        <span>
          YES <span className="price-yes">{yesPct}</span>
        </span>
        <StatusBadge market={market} />
      </div>
      <div className="card-row">
        <span>{market.status === "live" ? timeLeft(market.endTs, now) : `ends ${formatEnd(market.endTs)}`}</span>
        <span>#{market.marketId}</span>
      </div>
    </Link>
  );
}
