"use client";

// One-tap trading panel for the built-in demo account.
//
// All signing happens server-side (see lib/trader.ts and /api/trade);
// this component only reads quotes/positions and posts actions. Every
// action shows its outcome plainly: a Solscan link on success, the
// error text on failure — no silent failures.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface Position {
  account: string;
  sol: number;
  musdc: number;
  yes: number;
  no: number;
}

interface Quote {
  side: "yes" | "no";
  amountIn: number;
  estOut: number;
  minOut: number;
  price: number;
}

type Action =
  | "buyYes"
  | "buyNo"
  | "sellYes"
  | "sellNo"
  | "redeemPair"
  | "claimWinnings"
  | "claimLp";

function fmt(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  });
}

export default function TradePanel({
  marketId,
  status,
  winningSide,
}: {
  marketId: string;
  status: "live" | "ended" | "resolved";
  winningSide: number;
}) {
  const router = useRouter();
  const [unavailable, setUnavailable] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const [quoteYes, setQuoteYes] = useState<Quote | null>(null);
  const [quoteNo, setQuoteNo] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    detail: string;
    signatures: string[];
    solscan: string[];
  } | null>(null);

  const loadPosition = useCallback(async () => {
    try {
      const r = await fetch(`/api/position?marketId=${marketId}`);
      const j = await r.json();
      if (j.available === false) {
        // Hosted copy without the demo key: read-only mode.
        setUnavailable(true);
        setPosition(null);
        setError(null);
      } else if (j.ok) setPosition(j.position as Position);
      else setError(j.error ?? "Could not load the demo account position.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [marketId]);

  const loadQuotes = useCallback(async () => {
    if (status !== "live") return;
    try {
      const [ry, rn] = await Promise.all([
        fetch(`/api/quote?marketId=${marketId}&side=yes`).then((r) => r.json()),
        fetch(`/api/quote?marketId=${marketId}&side=no`).then((r) => r.json()),
      ]);
      if (ry.ok) setQuoteYes(ry.quote as Quote);
      if (rn.ok) setQuoteNo(rn.quote as Quote);
    } catch {
      // Quotes are advisory; the trade itself re-quotes server-side.
    }
  }, [marketId, status]);

  useEffect(() => {
    loadPosition();
    loadQuotes();
  }, [loadPosition, loadQuotes]);

  async function act(action: Action) {
    setBusy(action);
    setError(null);
    setResult(null);
    try {
      const r = await fetch("/api/trade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId, action }),
      });
      const j = await r.json();
      if (!j.ok) {
        setError(j.error ?? `Action ${action} failed.`);
      } else {
        setResult({
          detail: j.detail,
          signatures: j.signatures,
          solscan: j.solscan,
        });
        setPosition(j.position as Position);
        loadQuotes();
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const pairs =
    position === null ? 0 : Math.min(position.yes, position.no);
  const winBalance =
    position === null
      ? 0
      : winningSide === 1
        ? position.yes
        : winningSide === 2
          ? position.no
          : 0;

  return (
    <div>
      <p className="board-counts" style={{ marginTop: 0 }}>
        Demo account (the app&apos;s built-in burner wallet) — trades are
        signed server-side by this account on devnet. Play money only.
        {position && (
          <>
            {" "}
            Account{" "}
            <a
              href={`https://solscan.io/account/${position.account}?cluster=devnet`}
              target="_blank"
              rel="noreferrer"
            >
              {position.account.slice(0, 4)}…{position.account.slice(-4)}
            </a>{" "}
            · {fmt(position.sol)} SOL · {fmt(position.musdc)} mUSDC
          </>
        )}
      </p>

      {unavailable && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Demo trading runs on the project&apos;s local demo instance —
          this hosted copy is read-only.
        </div>
      )}

      {!unavailable && (
        <dl className="detail-grid" style={{ marginBottom: 12 }}>
          <div>
            <dt>Your YES</dt>
            <dd>{position ? fmt(position.yes) : "…"}</dd>
          </div>
          <div>
            <dt>Your NO</dt>
            <dd>{position ? fmt(position.no) : "…"}</dd>
          </div>
          <div>
            <dt>Redeemable pairs</dt>
            <dd>{position ? fmt(pairs) : "…"}</dd>
          </div>
        </dl>
      )}

      {status === "live" && !unavailable && (
        <div className="trade-actions">
          <button
            className="btn btn-yes"
            disabled={busy !== null}
            onClick={() => act("buyYes")}
          >
            {busy === "buyYes"
              ? "Buying…"
              : `Buy YES · 5 mUSDC${quoteYes ? ` (≈${fmt(quoteYes.estOut, 2)} YES)` : ""}`}
          </button>
          <button
            className="btn btn-no"
            disabled={busy !== null}
            onClick={() => act("buyNo")}
          >
            {busy === "buyNo"
              ? "Buying…"
              : `Buy NO · 5 mUSDC${quoteNo ? ` (≈${fmt(quoteNo.estOut, 2)} NO)` : ""}`}
          </button>
          {position !== null && position.yes > 0 && (
            <button
              className="btn"
              disabled={busy !== null}
              onClick={() => act("sellYes")}
            >
              {busy === "sellYes" ? "Selling…" : `Sell all YES (${fmt(position.yes, 2)})`}
            </button>
          )}
          {position !== null && position.no > 0 && (
            <button
              className="btn"
              disabled={busy !== null}
              onClick={() => act("sellNo")}
            >
              {busy === "sellNo" ? "Selling…" : `Sell all NO (${fmt(position.no, 2)})`}
            </button>
          )}
        </div>
      )}

      {!unavailable && (
      <div className="trade-actions">
        {pairs > 0 && (
          <button
            className="btn"
            disabled={busy !== null}
            onClick={() => act("redeemPair")}
          >
            {busy === "redeemPair"
              ? "Redeeming…"
              : `Redeem ${fmt(pairs, 2)} pairs → mUSDC`}
          </button>
        )}
        {status === "resolved" && winBalance > 0 && (
          <button
            className="btn btn-yes"
            disabled={busy !== null}
            onClick={() => act("claimWinnings")}
          >
            {busy === "claimWinnings"
              ? "Claiming…"
              : `Claim winnings (${fmt(winBalance, 2)} → mUSDC)`}
          </button>
        )}
      </div>
      )}

      {result && (
        <div className="notice" style={{ marginTop: 12 }}>
          <p style={{ margin: "0 0 6px" }}>{result.detail}</p>
          {result.solscan.map((url, i) => (
            <p key={url} style={{ margin: "2px 0" }}>
              <a href={url} target="_blank" rel="noreferrer">
                View transaction {result.signatures.length > 1 ? i + 1 : ""} on
                Solscan (devnet)
              </a>
            </p>
          ))}
        </div>
      )}
      {error && (
        <div className="error-box" style={{ marginTop: 12 }}>
          Trade failed: {error}
        </div>
      )}

      {!unavailable && (
        <p className="board-counts" style={{ marginBottom: 0 }}>
          Buys are the fixed 5 mUSDC demo size, quoted with the SDK&apos;s
          estimateSwapOutput and a 1% slippage guard. Sells use a
          conservative min-out bound (80% of spot value) — exact sell quotes
          need the vendored quoteSwap helpers, which are not in this
          workspace yet.
        </p>
      )}
    </div>
  );
}
