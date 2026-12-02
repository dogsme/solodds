import { listMarkets } from "@/lib/markets";
import MarketCard from "@/components/MarketCard";

// Live on-chain reads on every request — never statically prerendered.
export const dynamic = "force-dynamic";

const PAGE_LIMIT = 60;

export default async function HomePage() {
  const now = Math.floor(Date.now() / 1000);
  let board: Awaited<ReturnType<typeof listMarkets>> | null = null;
  let error: string | null = null;
  try {
    board = await listMarkets();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  return (
    <>
      <div className="board-head">
        <h1>Markets</h1>
        {board && (
          <span className="board-counts">
            {board.live} live · {board.total} total on devnet
          </span>
        )}
      </div>

      {error && (
        <div className="error-box">
          Could not reach the devnet RPC to load markets. ({error})
        </div>
      )}

      {board && board.markets.length === 0 && (
        <div className="notice">
          No markets collateralised in the app{"'"}s devnet mUSDC yet.
        </div>
      )}

      {board && board.hiddenOtherCollateral > 0 && (
        <p className="board-counts" style={{ marginBottom: 12 }}>
          This board lists only markets collateralised in the app{"'"}s
          devnet mUSDC — the mint the demo account can trade.{" "}
          {board.hiddenOtherCollateral} of {board.programTotal} program
          markets use other collateral mints and are hidden here (they stay
          reachable by direct link).
        </p>
      )}

      {board && board.markets.length > 0 && (
        <>
          <div className="market-grid">
            {board.markets.slice(0, PAGE_LIMIT).map((market) => (
              <MarketCard key={market.pda} market={market} now={now} />
            ))}
          </div>
          {board.markets.length > PAGE_LIMIT && (
            <p className="board-counts" style={{ marginTop: 16 }}>
              Showing the first {PAGE_LIMIT} of {board.total} markets (live
              first). Keeper-created markets join this board as the factory
              publishes them to the registry.
            </p>
          )}
        </>
      )}
    </>
  );
}
