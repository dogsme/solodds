import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMarketDetailById } from "@/lib/markets";
import { recordSnapshot } from "@/lib/snapshots";
import { APP_NAME, solscanAccountUrl, solscanTxUrl } from "@/lib/config";
import {
  StatusBadge,
  formatAmount,
  formatEnd,
  timeLeft,
} from "@/components/MarketCard";
import LpPanel from "@/components/LpPanel";
import PriceChart from "@/components/PriceChart";
import ShareButton from "@/components/ShareButton";
import TradePanel from "@/components/TradePanel";

// Live on-chain reads on every request — never statically prerendered.
export const dynamic = "force-dynamic";

// Share metadata (Day 4): OG/Twitter title is the market question and
// the description carries the live YES price + the app name, so a pasted
// /market/<id> link previews the market itself. Read at request time
// like the page; on any read failure, fall back to a generic title.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const market = await getMarketDetailById(id).catch(() => null);
  if (!market) {
    return { title: `Market not found — ${APP_NAME}` };
  }
  const yesTxt =
    market.yesPrice === null
      ? "YES price unavailable"
      : `YES ${(market.yesPrice * 100).toFixed(1)}%`;
  const title = market.question;
  const description = `${yesTxt} · ${APP_NAME} — one-tap prediction markets on Solana devnet (play money).`;
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      siteName: APP_NAME,
      url: `/market/${market.marketId}`,
    },
    twitter: { card: "summary", title, description },
  };
}

export default async function MarketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const now = Math.floor(Date.now() / 1000);
  const market = await getMarketDetailById(id).catch(() => null);
  if (!market) notFound();

  // Record this view as a price snapshot, then chart the accumulated
  // series (this view included). Snapshots are this app's own record of
  // live reads — see lib/snapshots.ts.
  const snapshots =
    market.yesPrice !== null
      ? await recordSnapshot(market.pda, {
          ts: now,
          yesPrice: market.yesPrice,
          reserveYes: market.reserveYes,
          reserveNo: market.reserveNo,
        }).catch(() => [])
      : [];

  const yesPct =
    market.yesPrice === null ? "—" : `${(market.yesPrice * 100).toFixed(1)}%`;
  const noPct =
    market.yesPrice === null
      ? "—"
      : `${((1 - market.yesPrice) * 100).toFixed(1)}%`;
  const registry = market.registry;
  const durationSecs = market.endTs - market.startTs;
  const durationLabel =
    durationSecs >= 3600
      ? `${(durationSecs / 3600).toFixed(1)}h`
      : `${Math.max(Math.round(durationSecs / 60), 1)}m`;

  return (
    <>
      <p>
        <Link href="/">← All markets</Link>
      </p>

      <section className="detail-panel">
        <h1>{market.question}</h1>
        <div className="card-row" style={{ marginBottom: 8 }}>
          <StatusBadge market={market} />
          <span>
            {market.status === "live"
              ? timeLeft(market.endTs, now)
              : `ended ${formatEnd(market.endTs)}`}
          </span>
        </div>
        <div className="big-price">
          <div>
            <label>Yes</label>
            <span className="yes">{yesPct}</span>
          </div>
          <div>
            <label>No</label>
            <span className="no">{noPct}</span>
          </div>
        </div>
        <p className="board-counts">
          Price is read from on-chain reserves with the pm-AMM accrual
          adjustment.
        </p>
        <ShareButton marketId={market.marketId} />
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>Trade — one tap, demo account</h1>
        <TradePanel
          marketId={market.marketId}
          status={market.status}
          winningSide={market.winningSide}
        />
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>YES price history</h1>
        <PriceChart snapshots={snapshots} />
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>Pool</h1>
        <dl className="detail-grid">
          <div>
            <dt>YES reserve</dt>
            <dd>{formatAmount(market.reserveYes)} mUSDC</dd>
          </div>
          <div>
            <dt>NO reserve</dt>
            <dd>{formatAmount(market.reserveNo)} mUSDC</dd>
          </div>
          <div>
            <dt>Total reserves</dt>
            <dd>{formatAmount(market.totalReserves)} mUSDC</dd>
          </div>
          <div>
            <dt>Effective liquidity (L)</dt>
            <dd>{formatAmount(market.effectiveLiquidity)} mUSDC</dd>
          </div>
          <div>
            <dt>Pool value V(P)</dt>
            <dd>
              {market.poolValue === null
                ? "—"
                : `${formatAmount(market.poolValue)} mUSDC`}
            </dd>
          </div>
          <div>
            <dt>LP shares outstanding</dt>
            <dd>{formatAmount(market.totalLpShares)}</dd>
          </div>
          <div>
            <dt>Last accrual</dt>
            <dd>{formatEnd(market.lastAccrualTs)}</dd>
          </div>
          <div>
            <dt>Seed price</dt>
            <dd>
              {market.initialPriceBps === 0
                ? "50.0% (legacy open)"
                : `${(market.initialPriceBps / 100).toFixed(1)}% YES`}
            </dd>
          </div>
        </dl>
        <p className="board-counts" style={{ marginBottom: 0 }}>
          Reserves and L are shown accrual-adjusted to now (the same rescale
          the price uses), not the stale stored values. Amounts are devnet
          mUSDC — play money.
        </p>
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>Liquidity (LP)</h1>
        <LpPanel marketId={market.marketId} status={market.status} />
      </section>

      <section className="detail-panel">
        <dl className="detail-grid">
          <div>
            <dt>Market id</dt>
            <dd>{market.marketId}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              {market.status}
              {market.resolved
                ? ` — ${market.winningSide === 1 ? "YES" : "NO"} won`
                : ""}
            </dd>
          </div>
          <div>
            <dt>Time remaining</dt>
            <dd>
              {market.status === "live"
                ? timeLeft(market.endTs, now)
                : "none — market ended"}
            </dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{durationLabel}</dd>
          </div>
          <div>
            <dt>Market account</dt>
            <dd>
              <a href={solscanAccountUrl(market.pda)} target="_blank" rel="noreferrer">
                {market.pda}
              </a>
            </dd>
          </div>
          <div>
            <dt>Authority</dt>
            <dd>
              <a href={solscanAccountUrl(market.authority)} target="_blank" rel="noreferrer">
                {market.authority}
              </a>
            </dd>
          </div>
          <div>
            <dt>Collateral vault</dt>
            <dd>
              <a href={solscanAccountUrl(market.vault)} target="_blank" rel="noreferrer">
                {market.vault}
              </a>
            </dd>
          </div>
          <div>
            <dt>YES mint</dt>
            <dd>
              <a href={solscanAccountUrl(market.yesMint)} target="_blank" rel="noreferrer">
                {market.yesMint}
              </a>
            </dd>
          </div>
          <div>
            <dt>NO mint</dt>
            <dd>
              <a href={solscanAccountUrl(market.noMint)} target="_blank" rel="noreferrer">
                {market.noMint}
              </a>
            </dd>
          </div>
          <div>
            <dt>Starts</dt>
            <dd>{formatEnd(market.startTs)}</dd>
          </div>
          <div>
            <dt>Ends</dt>
            <dd>{formatEnd(market.endTs)}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>{registry?.category ?? "on-chain only"}</dd>
          </div>
        </dl>
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>Resolution</h1>
        {registry ? (
          <dl className="detail-grid">
            <div>
              <dt>Rule</dt>
              <dd>{registry.resolutionRule}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>{registry.resolutionSource}</dd>
            </div>
            {registry.strike && (
              <div>
                <dt>Strike</dt>
                <dd>
                  {registry.strike.asset} {registry.strike.direction}{" "}
                  ${registry.strike.thresholdUsd}
                </dd>
              </div>
            )}
            <div>
              <dt>Created by</dt>
              <dd>{registry.createdBy}</dd>
            </div>
            {registry.resolution ? (
              <>
                <div>
                  <dt>Outcome</dt>
                  <dd>{registry.resolution.winningSide.toUpperCase()}</dd>
                </div>
                <div>
                  <dt>Evidence price</dt>
                  <dd>{registry.resolution.evidencePrice ?? "—"}</dd>
                </div>
                <div>
                  <dt>Resolution tx</dt>
                  <dd>
                    <a
                      href={solscanTxUrl(registry.resolution.resolveTx)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {registry.resolution.resolveTx}
                    </a>
                  </dd>
                </div>
              </>
            ) : (
              <div>
                <dt>Outcome</dt>
                <dd>Not resolved yet</dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="board-counts" style={{ margin: 0 }}>
            This market was created outside {`the app's`} registry (for example
            by the pm-AMM quickstart), so no published resolution rule is
            recorded here. Its on-chain state above is complete and
            authoritative.
          </p>
        )}
      </section>
    </>
  );
}
