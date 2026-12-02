"use client";

// LP section for the built-in demo account.
//
// The demo account's LP position lives in an on-chain LpPosition PDA;
// this component reads it via /api/lp, deposits via POST /api/lp, and on
// resolved markets runs the existing two-step claim through /api/trade
// (action "claimLp": claimLpResiduals pays outcome tokens, then
// claimWinnings converts the winning side at exactly 1:1). Signing is
// server-side only — see lib/trader.ts. Outcomes are shown plainly:
// a Solscan link on success, the error text on failure.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface LpInfo {
  shares: number;
  deposited: number;
}

function fmt(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  });
}

export default function LpPanel({
  marketId,
  status,
}: {
  marketId: string;
  status: "live" | "ended" | "resolved";
}) {
  const router = useRouter();
  const [unavailable, setUnavailable] = useState(false);
  const [lp, setLp] = useState<LpInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState("25");
  const [busy, setBusy] = useState<"deposit" | "claim" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    detail: string;
    solscan: string[];
    count: number;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/lp?marketId=${marketId}`);
      const j = await r.json();
      if (j.available === false) {
        // Hosted copy without the demo key: read-only mode.
        setUnavailable(true);
        setLp(null);
        setLoadError(null);
      } else if (j.ok) {
        setLp(j.lp as LpInfo);
        setLoadError(null);
      } else {
        setLoadError(j.error ?? "Could not load the LP position.");
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [marketId]);

  useEffect(() => {
    load();
  }, [load]);

  async function deposit() {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter an amount above 0 mUSDC.");
      return;
    }
    setBusy("deposit");
    setError(null);
    setResult(null);
    try {
      const r = await fetch("/api/lp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId, amountMusdc: value }),
      });
      const j = await r.json();
      if (!j.ok) {
        setError(j.error ?? "Deposit failed.");
      } else {
        setResult({ detail: j.detail, solscan: j.solscan, count: j.signatures.length });
        if (j.position) {
          setLp({ shares: j.position.lpShares, deposited: j.position.lpDeposited });
        }
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function claim() {
    setBusy("claim");
    setError(null);
    setResult(null);
    try {
      const r = await fetch("/api/trade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId, action: "claimLp" }),
      });
      const j = await r.json();
      if (!j.ok) {
        setError(j.error ?? "Claim failed.");
      } else {
        setResult({ detail: j.detail, solscan: j.solscan, count: j.signatures.length });
        if (j.position) {
          setLp({ shares: j.position.lpShares, deposited: j.position.lpDeposited });
        }
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <p className="board-counts" style={{ marginTop: 0 }}>
        Liquidity providing for the demo account. LP shares and deposits
        below are read from the account&apos;s on-chain LP position —
        devnet play money.
      </p>

      {loadError && (
        <div className="error-box" style={{ marginBottom: 12 }}>
          Could not load the LP position. ({loadError})
        </div>
      )}

      {unavailable && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Demo trading runs on the project&apos;s local demo instance —
          this hosted copy is read-only.
        </div>
      )}

      {!unavailable && (
        <dl className="detail-grid" style={{ marginBottom: 12 }}>
          <div>
            <dt>LP shares held</dt>
            <dd>{lp ? fmt(lp.shares) : "…"}</dd>
          </div>
          <div>
            <dt>Deposited as LP</dt>
            <dd>{lp ? `${fmt(lp.deposited)} mUSDC` : "…"}</dd>
          </div>
        </dl>
      )}

      {lp !== null && lp.shares <= 0 && status !== "resolved" && (
        <p className="board-counts">
          The demo account holds no LP position on this market yet.
        </p>
      )}

      {status === "live" && !unavailable && (
        <div className="lp-form">
          <label className="field" style={{ flex: "1 1 180px" }}>
            <span>Amount (mUSDC)</span>
            <input
              type="number"
              min="0"
              max="200"
              step="any"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
            />
            <small>Up to 200 mUSDC per deposit, from the demo account.</small>
          </label>
          <button className="btn" disabled={busy !== null} onClick={deposit}>
            {busy === "deposit" ? "Depositing…" : "Add liquidity"}
          </button>
        </div>
      )}

      {status === "ended" && (
        <p className="board-counts" style={{ marginBottom: 0 }}>
          This market has ended. Once it is resolved, LP residuals can be
          claimed here.
        </p>
      )}

      {status === "resolved" && !unavailable && (
        <div className="trade-actions">
          <button className="btn" disabled={busy !== null} onClick={claim}>
            {busy === "claim" ? "Claiming…" : "Claim LP residuals"}
          </button>
        </div>
      )}

      {result && (
        <div className="notice" style={{ marginTop: 12 }}>
          <p style={{ margin: "0 0 6px" }}>{result.detail}</p>
          {result.solscan.map((url, i) => (
            <p key={url} style={{ margin: "2px 0" }}>
              <a href={url} target="_blank" rel="noreferrer">
                View transaction {result.count > 1 ? i + 1 : ""} on Solscan
                (devnet)
              </a>
            </p>
          ))}
        </div>
      )}
      {error && (
        <div className="error-box" style={{ marginTop: 12 }}>
          LP action failed: {error}
        </div>
      )}

      <p className="board-counts" style={{ marginBottom: 0 }}>
        {status === "resolved"
          ? "Claiming is two steps: residuals are paid in outcome tokens first, then the winning side converts to mUSDC at exactly 1:1."
          : "After the market resolves, residuals are claimed here in two steps: outcome tokens first, then the winning side converts to mUSDC at exactly 1:1."}
      </p>
    </div>
  );
}
