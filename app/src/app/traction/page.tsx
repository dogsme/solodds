import Link from "next/link";
import { getRegistry, listMarkets } from "@/lib/markets";
import { getDemoBalances } from "@/lib/trader";
import { APP_NAME, solscanAccountUrl, solscanTxUrl } from "@/lib/config";
import { formatAmount, formatEnd } from "@/components/MarketCard";

// Every number on this page is read live at request time from a named
// source: the registry JSON this app/keeper writes, an on-chain board
// read through the pm-AMM SDK, or the demo account's on-chain balances.
// Nothing here is estimated or projected. One metric is deliberately
// absent: a count of swaps executed through the app. The app keeps no
// durable swap log, so that number is not reliably countable — we omit
// it rather than guess.
export const dynamic = "force-dynamic";

export default async function TractionPage() {
  const registry = await getRegistry().catch(() => []);
  const resolved = registry.filter((e) => e.resolution !== null);
  const byCategory = new Map<string, number>();
  for (const e of registry) {
    byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + 1);
  }

  let board: Awaited<ReturnType<typeof listMarkets>> | null = null;
  let boardError: string | null = null;
  try {
    board = await listMarkets();
  } catch (e) {
    boardError = e instanceof Error ? e.message : String(e);
  }

  let balances: Awaited<ReturnType<typeof getDemoBalances>> | null = null;
  let balanceError: string | null = null;
  try {
    balances = await getDemoBalances();
  } catch (e) {
    balanceError = e instanceof Error ? e.message : String(e);
  }

  return (
    <>
      <div className="board-head">
        <h1>Traction — the honest numbers</h1>
      </div>

      <section className="detail-panel">
        <p style={{ marginTop: 0 }}>
          {APP_NAME} runs on Solana <strong>devnet</strong> with play-money
          tokens. This page exists so every claim about usage can be
          checked: each figure names where it was read from, and anything
          we cannot count reliably is left out instead of estimated.
        </p>
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>Markets published by this app</h1>
        <p className="board-counts" style={{ marginTop: 0 }}>
          Source: the project registry (repo/registry/markets.json),
          written by the keeper and by this app&apos;s create flow.
        </p>
        <dl className="detail-grid">
          <div>
            <dt>Markets created</dt>
            <dd>{registry.length}</dd>
          </div>
          <div>
            <dt>Resolved with evidence</dt>
            <dd>{resolved.length}</dd>
          </div>
          {[...byCategory.entries()].map(([cat, n]) => (
            <div key={cat}>
              <dt>Category: {cat}</dt>
              <dd>{n}</dd>
            </div>
          ))}
        </dl>
        {registry.length === 0 ? (
          <div className="notice">
            No markets have been published to the registry yet.
          </div>
        ) : (
          <div className="traction-list">
            {registry.map((e) => (
              <div key={e.marketPda} className="traction-row">
                <Link href={`/market/${e.marketId}`}>{e.question}</Link>
                <span className="board-counts">
                  {e.category} · ends {formatEnd(e.endTs)} ·{" "}
                  {e.resolution
                    ? `resolved ${e.resolution.winningSide.toUpperCase()} at $${e.resolution.evidencePrice ?? "—"}`
                    : "not resolved yet"}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>Resolutions, with evidence</h1>
        <p className="board-counts" style={{ marginTop: 0 }}>
          Source: registry resolution records. The evidence price is the
          CoinGecko SOL/USD spot read at expiry — the source named in each
          market&apos;s published rule (disclosed on the market page).
        </p>
        {resolved.length === 0 ? (
          <div className="notice">No resolutions recorded yet.</div>
        ) : (
          <div className="traction-list">
            {resolved.map((e) => (
              <div key={e.marketPda} className="traction-row">
                <Link href={`/market/${e.marketId}`}>{e.question}</Link>
                <span className="board-counts">
                  {e.resolution!.winningSide.toUpperCase()} won · evidence
                  price ${e.resolution!.evidencePrice ?? "—"} ·{" "}
                  <a
                    href={solscanTxUrl(e.resolution!.resolveTx)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    resolution tx
                  </a>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>The board right now</h1>
        <p className="board-counts" style={{ marginTop: 0 }}>
          Source: live on-chain read of all pm-AMM markets via the SDK at
          page load.
        </p>
        {boardError && (
          <div className="error-box">
            Could not reach the devnet RPC to read the board. ({boardError})
          </div>
        )}
        {board && (
          <dl className="detail-grid">
            <div>
              <dt>Live markets (tradeable)</dt>
              <dd>{board.live}</dd>
            </div>
            <div>
              <dt>Total tradeable markets</dt>
              <dd>{board.total}</dd>
            </div>
            <div>
              <dt>Hidden (other collateral mints)</dt>
              <dd>{board.hiddenOtherCollateral}</dd>
            </div>
            <div>
              <dt>All program markets</dt>
              <dd>{board.programTotal}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className="detail-panel">
        <h1 style={{ fontSize: 17 }}>Demo account</h1>
        <p className="board-counts" style={{ marginTop: 0 }}>
          Source: on-chain balances of the app&apos;s built-in demo
          account, read at page load.
        </p>
        {balanceError && (
          <div className="error-box">
            Could not read the demo account balances. ({balanceError})
          </div>
        )}
        {balances && (
          <dl className="detail-grid">
            <div>
              <dt>Account</dt>
              <dd>
                <a
                  href={solscanAccountUrl(balances.account)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {balances.account}
                </a>
              </dd>
            </div>
            <div>
              <dt>SOL</dt>
              <dd>{formatAmount(balances.sol, 4)}</dd>
            </div>
            <div>
              <dt>mUSDC</dt>
              <dd>{formatAmount(balances.musdc)}</dd>
            </div>
          </dl>
        )}
        <p className="board-counts" style={{ marginBottom: 0 }}>
          Not shown: a swap count for the app. The app keeps no durable
          swap log, so that number cannot be counted reliably — it is
          omitted rather than estimated. Every swap the demo account makes
          is still visible on its Solscan page above.
        </p>
      </section>
    </>
  );
}
