import { APP_NAME } from "@/lib/config";
import { demoTradingAvailable } from "@/lib/trader";
import CreateMarketForm from "@/components/CreateMarketForm";

// The current SOL price is read fresh on every request (it seeds the
// default strike and the helper text); never statically prerendered.
export const dynamic = "force-dynamic";

async function readSolPrice(): Promise<number | null> {
  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd",
      { headers: { accept: "application/json" }, cache: "no-store" },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { solana?: { usd?: unknown } };
    const usd = body?.solana?.usd;
    return typeof usd === "number" && usd > 0 ? usd : null;
  } catch {
    return null;
  }
}

export default async function CreatePage() {
  const solPrice = await readSolPrice();
  // Filesystem-only check (never throws): false on hosted copies that
  // have no demo key file, where creating is disabled (read-only note).
  const demoAvailable = await demoTradingAvailable();
  return (
    <>
      <div className="board-head">
        <h1>Create a market</h1>
      </div>

      <section className="detail-panel">
        <p style={{ marginTop: 0 }}>
          Ask a yes/no question about the SOL price, pick the strike and
          how long the market runs, and seed it with liquidity. The market
          is created on-chain by {APP_NAME}
          {"'"}s built-in demo account (devnet play money) and published
          to the registry with its resolution rule before it opens:{" "}
          <strong>
            YES if the CoinGecko SOL/USD price at expiry is above the
            strike, otherwise NO.
          </strong>
        </p>
        <p>
          The creator earns the pm-AMM{"'"}s built-in{" "}
          <strong>50% creator share of the 2% swap fee</strong> — that is
          the honest reason to share a market you create. Here the creator
          is the demo account, so the share accrues to it.
        </p>
        <p className="board-counts" style={{ marginBottom: 0 }}>
          The program enforces a minimum duration of 600 seconds (10
          minutes); shorter markets revert on-chain. The on-chain market
          name is capped at 64 bytes, so keep the question short.
        </p>
      </section>

      <section className="detail-panel">
        <CreateMarketForm solPrice={solPrice} demoAvailable={demoAvailable} />
      </section>
    </>
  );
}
