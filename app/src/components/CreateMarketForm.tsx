"use client";

import { useState } from "react";
import Link from "next/link";

// Create-a-market form (Day 4). Posts to /api/create; the server runs
// the proven create + seed flow with the demo account and publishes the
// registry entry. Duration is entered in minutes and converted to
// seconds here; the 600s program minimum is enforced in this form AND
// again on the server (lib/trader.ts) AND by the program itself.

const MIN_MINUTES = 10; // 600s on-chain minimum
const MAX_SEED = 200;

interface CreateResult {
  marketId: string;
  marketUrl: string;
  detail: string;
  signatures: string[];
  solscan: string[];
}

export default function CreateMarketForm({
  solPrice,
  demoAvailable = true,
}: {
  solPrice: number | null;
  demoAvailable?: boolean;
}) {
  const defaultStrike = solPrice ? Math.round(solPrice) : "";
  const [question, setQuestion] = useState(
    defaultStrike ? `SOL above $${defaultStrike} soon?` : "",
  );
  const [strike, setStrike] = useState<string>(
    defaultStrike ? String(defaultStrike) : "",
  );
  const [minutes, setMinutes] = useState<string>("11");
  const [seed, setSeed] = useState<string>("50");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateResult | null>(null);

  const questionBytes = new TextEncoder().encode(question).length;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    const strikeUsd = Number(strike);
    const durationSecs = Math.round(Number(minutes) * 60);
    const seedMusdc = Number(seed);
    if (!question.trim()) return setError("Question is required.");
    if (questionBytes > 64) {
      return setError(
        `Question is ${questionBytes} bytes — the on-chain name cap is 64 bytes. Shorten it.`,
      );
    }
    if (!Number.isFinite(strikeUsd) || strikeUsd <= 0) {
      return setError("Strike must be a positive USD price.");
    }
    if (!Number.isFinite(durationSecs) || durationSecs < MIN_MINUTES * 60) {
      return setError(
        `Duration must be at least ${MIN_MINUTES} minutes (600 seconds) — the program rejects shorter markets.`,
      );
    }
    if (!Number.isFinite(seedMusdc) || seedMusdc <= 0 || seedMusdc > MAX_SEED) {
      return setError(`Seed must be between 0 and ${MAX_SEED} mUSDC.`);
    }
    setBusy(true);
    try {
      const res = await fetch("/api/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: question.trim(),
          strikeUsd,
          durationSecs,
          seedMusdc,
        }),
      });
      const body = (await res.json()) as
        | ({ ok: true } & CreateResult)
        | { ok: false; error: string };
      if (!body.ok) {
        setError(body.error);
      } else {
        setResult(body);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!demoAvailable) {
    return (
      <div className="notice">
        Demo trading runs on the project&apos;s local demo instance —
        this hosted copy is read-only.
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="form-grid">
        <label className="field field-wide">
          <span>Question (yes/no, about the SOL price)</span>
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="SOL above $75 at expiry?"
            required
          />
          <small>
            {questionBytes}/64 bytes (on-chain name cap). Phrase it so YES
            means the price ends above your strike.
          </small>
        </label>

        <label className="field">
          <span>Strike (USD)</span>
          <input
            type="number"
            value={strike}
            onChange={(e) => setStrike(e.target.value)}
            min="0"
            step="any"
            placeholder="75"
            required
          />
          <small>
            {solPrice
              ? `SOL is $${solPrice.toFixed(2)} right now (CoinGecko).`
              : "Live SOL price unavailable — pick a strike."}{" "}
            YES wins if the price at expiry is above this.
          </small>
        </label>

        <label className="field">
          <span>Duration (minutes)</span>
          <input
            type="number"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            min={MIN_MINUTES}
            step="1"
            required
          />
          <small>Minimum {MIN_MINUTES} minutes (600s, enforced on-chain).</small>
        </label>

        <label className="field">
          <span>Seed liquidity (mUSDC)</span>
          <input
            type="number"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            min="1"
            max={MAX_SEED}
            step="any"
            required
          />
          <small>
            From the demo account{"'"}s balance; you get it back (minus
            trading PnL) when the market resolves and residuals are claimed.
          </small>
        </label>
      </div>

      <div className="trade-actions">
        <button type="submit" className="btn btn-yes" disabled={busy}>
          {busy ? "Creating on-chain…" : "Create market"}
        </button>
      </div>

      {error && <div className="error-box">{error}</div>}

      {result && (
        <div className="notice" style={{ marginTop: 12 }}>
          <p style={{ marginTop: 0 }}>{result.detail}</p>
          <p>
            <Link href={result.marketUrl}>View your market →</Link>
          </p>
          <p className="board-counts" style={{ marginBottom: 0 }}>
            Transactions:{" "}
            {result.signatures.map((sig, i) => (
              <span key={sig}>
                {i > 0 ? " · " : ""}
                <a href={result.solscan[i]} target="_blank" rel="noreferrer">
                  {sig.slice(0, 12)}…
                </a>
              </span>
            ))}
          </p>
        </div>
      )}
    </form>
  );
}
