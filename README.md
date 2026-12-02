# SolOdds — one-tap prediction markets on Solana

**SolOdds** is a consumer prediction-market app built entirely on the
[Predict pm-AMM](https://predict-pm-amm.dev) — the open-source
implementation of Paradigm's pm-AMM (Moallemi & Robinson, 2024) on
Solana. Open the board, tap YES or NO, and the trade settles on-chain:
every market is a real pm-AMM market, priced from its own reserves and
settled by its published resolution rule. No order book, no market
maker to wait for.

Built for the Solana "Perps and Prediction Markets" hackathon
(main track + PREDICT Spark pm-AMM sponsor bounty).

> **Devnet only.** This build runs on Solana devnet with play-money
> tokens (devnet mUSDC). Nothing here touches mainnet or real funds.

## Why the pm-AMM

An outcome token pays $1 or $0 and is most volatile near 50% and near
expiry. Constant-product AMMs bleed their LPs exactly there; LMSR fixes
the loss but offers thin, uniform depth; an order book needs market
makers a brand-new market doesn't have. The pm-AMM concentrates
liquidity where uncertainty peaks and decays it as expiry nears
(`L_eff = L0·√(T−t)`), so the expected arbitrage loss is a constant
fraction of pool value at every price and every moment — LPs survive
short-horizon markets, which is what makes a *market factory* possible:
anyone can create a market, seed it, and let the curve do the rest.

## What the app does

- **Market board** — every pm-AMM market collateralised in the app's
  devnet mUSDC, live-first, with accrual-aware YES prices read from
  on-chain reserves. Markets on other collateral mints are counted and
  disclosed as hidden (they stay reachable by direct link).
- **Market pages** — live YES/NO price, a price chart built from this
  app's own recorded snapshots of live reads (no backfilled history),
  the full pool panel (reserves, effective liquidity L, pool value
  V(P), LP shares), share links with Open Graph previews, and the
  market's published resolution rule with its evidence after resolution.
- **One-tap trading** — Buy YES / Buy NO at a fixed 5 mUSDC demo size,
  sell-all, redeem YES+NO pairs (pays exactly 1:1), claim winnings
  (exactly 1:1).
- **LP surface** — add liquidity to any live market and see the LP
  position (shares + deposited) read from the on-chain LpPosition PDA;
  after resolution, claim LP residuals in the proven two steps
  (residuals pay out in outcome tokens, then the winning side converts
  to mUSDC at exactly 1:1).
- **Create a market** — question, strike, duration (program minimum
  600 s), and seed. The market is created on-chain and published to the
  registry with its resolution rule *before* it opens. The creator
  earns the pm-AMM's built-in 50% creator share of the 2% swap fee.
- **Keeper** — an automated market factory + resolver: it creates and
  seeds rolling short-horizon SOL price markets, publishes them to the
  registry, and after expiry resolves each one under its published rule
  and claims the LP residuals.
- **Traction page** — the honest numbers: markets published, markets
  resolved with their evidence and resolution transactions, live board
  totals, and demo-account balances, each labelled with its source.
  Anything that cannot be counted reliably is omitted, not estimated.

## The demo-account model (read this before judging the wallet UX)

Trading signs with a **built-in demo account** — a devnet-only burner
wallet whose key lives on the server (see `.env.example` in `app/`),
never in this repo and never in the browser. That is a deliberate
hackathon-scope choice: it makes the one-tap flow demoable end-to-end
with zero wallet setup, at the cost of the account being shared by
every visitor. It is labelled "demo account — play money" everywhere
it acts. A production version would swap the signer for the visitor's
own wallet; every other part of the flow (quotes, min-out guards,
claims) is signer-agnostic.

## Honesty notes

- **Resolution source.** Markets published here resolve on the
  **CoinGecko SOL/USD spot price read at expiry**, and the rule says so
  verbatim in the registry and on each market page. (The Pyth Hermes
  price endpoints returned "unauthorized" from our build host, so
  CoinGecko is the source actually read; the Pyth SOL/USD feed id is
  recorded in each registry entry for reference.) The keeper never
  resolves a market that has no published rule in the registry.
- **Sell quotes.** Buys are quoted with the SDK's `estimateSwapOutput`
  and a 1% slippage guard. Exact sell quotes need vendored quoteSwap
  helpers that are not available in this workspace, so sells use a
  disclosed conservative bound — min-out = 80% of the spot value of the
  tokens sold — stated in the UI next to the sell buttons.
- **Prices.** Displayed prices and reserves are accrual-adjusted
  (stored reserves are stale from `lastAccrualTs`; they are rescaled by
  the L_eff decay before pricing), the same math as the trades.
- **No fake traction.** The keeper creates, seeds, resolves, and
  claims. It never trades against its own markets, and the traction
  page publishes only numbers that can be read back from the registry
  or the chain.

## Pieces

| Dir | What |
|---|---|
| `app/` | Next.js web app: board, market pages, one-tap trading, LP surface, create-a-market, traction page, JSON API routes |
| `keeper/` | Node CJS keeper: `factory.cjs` (create + seed + publish), `resolver.cjs` (resolve under the published rule + two-step LP claim), `keeper-v1.cjs` (the original single-process cycle) |
| `registry/` | `markets.json` — the published market registry (question, rule, source, strike, resolution evidence) |
| `docs/` | `REGISTRY.md` — the frozen registry format |

## Run it

App (from `app/`):

```bash
npm install
cp .env.example .env.local   # then point BUILDER_KEY_PATH at your devnet key file
npm run build
npm run start                # http://localhost:3000
```

The demo key file is a Solana keypair JSON (byte array) stored
**outside** the repo with `0600` permissions. Never commit a key, even
a devnet one — `.gitignore` blocks `*-wallet.json`, `.env*`, and keypair
files on purpose.

Keeper (from `keeper/`):

```bash
npm install
BUILDER_KEY_PATH=/path/to/key.json node -r ./polling-confirm.cjs factory.cjs
BUILDER_KEY_PATH=/path/to/key.json node -r ./polling-confirm.cjs resolver.cjs
```

`factory.cjs` knobs: `DURATION_SECS` (≥ 600), `SEED_MUSDC`.
`RESOLVER_SKIP_CLAIM=1` makes the resolver resolve + record but leave
the LP claim to the app. Example cron lines are in `keeper/README.md`.
One environment note: this workspace's egress proxy breaks Solana
websocket confirmation, so every sending process preloads a
polling-confirm helper (HTTPS `getSignatureStatuses` polling) — the app
applies the same patch server-side in `app/src/lib/confirm.ts`.

## Facts (devnet)

| | |
|---|---|
| pm-AMM program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral mint (devnet mUSDC) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Demo account | `2zwkqP2cKY3SLsiHGTc6sHrZ145nxf4sfEjLnQ8HDxNU` |
| SDK | `@pm-amm/sdk` 0.2.0 |
| Stack | Next.js 15 / React 19 / TypeScript, Node CJS keeper |

## Status

Days 1–5 of the hackathon build are complete and every flow above is
proven end-to-end on devnet with recorded transaction signatures (see
the `BUILD-DAY*.md` logs in the project workspace). Deployment and the
public repo link are added at submission time.
