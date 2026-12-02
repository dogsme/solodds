import type { PriceSnapshot } from "@/lib/snapshots";
import { formatEnd } from "./MarketCard";

// YES-price chart drawn from this app's own recorded snapshots (see
// lib/snapshots.ts). The y-axis is the full 0–100% probability range so
// the scale can never exaggerate a move. With fewer than two points there
// is no line to draw yet — the component says so instead of faking one.

const W = 640;
const H = 190;
const PAD_L = 44;
const PAD_R = 10;
const PAD_T = 10;
const PAD_B = 24;

function pct(p: number): string {
  return `${(p * 100).toFixed(1)}%`;
}

export default function PriceChart({
  snapshots,
}: {
  snapshots: PriceSnapshot[];
}) {
  if (snapshots.length === 0) {
    return (
      <p className="board-counts" style={{ margin: 0 }}>
        No snapshots recorded yet for this market.
      </p>
    );
  }

  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  const min = Math.min(...snapshots.map((s) => s.yesPrice));
  const max = Math.max(...snapshots.map((s) => s.yesPrice));

  const header = (
    <div className="chart-meta">
      <span>
        {snapshots.length} snapshot{snapshots.length === 1 ? "" : "s"} · latest{" "}
        {pct(last.yesPrice)}
      </span>
      <span>
        range {pct(min)} – {pct(max)}
      </span>
    </div>
  );

  if (snapshots.length === 1) {
    const cy = PAD_T + (1 - first.yesPrice) * (H - PAD_T - PAD_B);
    return (
      <>
        {header}
        <div className="chart-wrap">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="YES price chart">
            {[0, 0.5, 1].map((g) => {
              const y = PAD_T + (1 - g) * (H - PAD_T - PAD_B);
              return (
                <g key={g}>
                  <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} className="chart-grid" />
                  <text x={PAD_L - 6} y={y + 4} textAnchor="end" className="chart-label">
                    {pct(g)}
                  </text>
                </g>
              );
            })}
            <circle cx={PAD_L + 24} cy={cy} r={4.5} className="chart-dot" />
          </svg>
        </div>
        <p className="board-counts" style={{ margin: 0 }}>
          Accumulating live snapshots — only one point so far (recorded{" "}
          {formatEnd(first.ts)}). This chart is built from real on-chain reads
          taken when this page is viewed; reload later to add more points.
          No historical data is backfilled.
        </p>
      </>
    );
  }

  const t0 = first.ts;
  const t1 = last.ts;
  const span = Math.max(t1 - t0, 1);
  const x = (ts: number) =>
    PAD_L + ((ts - t0) / span) * (W - PAD_L - PAD_R);
  const y = (p: number) => PAD_T + (1 - p) * (H - PAD_T - PAD_B);
  const points = snapshots
    .map((s) => `${x(s.ts).toFixed(1)},${y(s.yesPrice).toFixed(1)}`)
    .join(" ");

  return (
    <>
      {header}
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="YES price chart">
          {[0, 0.25, 0.5, 0.75, 1].map((g) => {
            const gy = y(g);
            return (
              <g key={g}>
                <line x1={PAD_L} x2={W - PAD_R} y1={gy} y2={gy} className="chart-grid" />
                <text x={PAD_L - 6} y={gy + 4} textAnchor="end" className="chart-label">
                  {pct(g)}
                </text>
              </g>
            );
          })}
          <polyline points={points} className="chart-line" fill="none" />
          <circle cx={x(last.ts)} cy={y(last.yesPrice)} r={4} className="chart-dot" />
          <text x={PAD_L} y={H - 6} className="chart-label">
            {formatEnd(t0)}
          </text>
          <text x={W - PAD_R} y={H - 6} textAnchor="end" className="chart-label">
            {formatEnd(t1)}
          </text>
        </svg>
      </div>
      <p className="board-counts" style={{ margin: 0 }}>
        Built from live snapshots this app records when this page is viewed —
        not a historical feed. No data is backfilled.
      </p>
    </>
  );
}
