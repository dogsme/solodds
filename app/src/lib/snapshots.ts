// Server-side, append-only YES-price snapshot store.
//
// There is no historical price feed for pm-AMM markets, so the detail page
// chart is built from snapshots this app records itself: every time a
// market detail page is rendered, the current on-chain read (timestamp,
// accrual-aware YES price, accrual-adjusted reserves) is appended to a
// JSON file under the app (data/snapshots.json), keyed by market PDA.
// Nothing is backfilled or fabricated — a market's series starts at the
// first view and grows one point per view (throttled to one point per
// MIN_GAP_SECONDS per market so refresh spam cannot flood the file).

import { promises as fs } from "fs";
import path from "path";

export interface PriceSnapshot {
  /** Unix seconds when the snapshot was read from chain. */
  ts: number;
  /** Accrual-aware YES price in [0, 1]. */
  yesPrice: number;
  /** Accrual-adjusted reserves, whole mUSDC. */
  reserveYes: number | null;
  reserveNo: number | null;
}

type SnapshotFile = Record<string, PriceSnapshot[]>;

const MIN_GAP_SECONDS = 20;
const MAX_POINTS_PER_MARKET = 1000;

function storePath(): string {
  return path.join(process.cwd(), "data", "snapshots.json");
}

async function readStore(): Promise<SnapshotFile> {
  try {
    const parsed = JSON.parse(await fs.readFile(storePath(), "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as SnapshotFile;
    }
    return {};
  } catch {
    return {};
  }
}

export async function getSnapshots(pda: string): Promise<PriceSnapshot[]> {
  const store = await readStore();
  const series = store[pda];
  return Array.isArray(series) ? series : [];
}

/**
 * Append one snapshot for a market. Best-effort: any filesystem failure is
 * swallowed so a read-only deployment still renders the page (the chart
 * then simply shows whatever history exists). Returns the market's full
 * series after the append attempt.
 */
export async function recordSnapshot(
  pda: string,
  snapshot: PriceSnapshot,
): Promise<PriceSnapshot[]> {
  try {
    const store = await readStore();
    const series = Array.isArray(store[pda]) ? store[pda] : [];
    const last = series[series.length - 1];
    if (!last || snapshot.ts - last.ts >= MIN_GAP_SECONDS) {
      series.push(snapshot);
      if (series.length > MAX_POINTS_PER_MARKET) {
        series.splice(0, series.length - MAX_POINTS_PER_MARKET);
      }
      store[pda] = series;
      await fs.mkdir(path.dirname(storePath()), { recursive: true });
      await fs.writeFile(storePath(), JSON.stringify(store));
    }
    return series;
  } catch {
    return getSnapshots(pda);
  }
}
