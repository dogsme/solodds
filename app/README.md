# app/ — Next.js frontend (SolOdds)

Market board, market pages with snapshot price charts and pool panels,
one-tap trading, LP surface, create-a-market, and the traction page.
See the repo-root `README.md` for the full picture and honesty notes.

Integration notes (all proven on devnet, see the BUILD-DAY logs in the
project workspace):

- Reads go through the pm-AMM SDK's read-only client; prices and
  reserves are accrual-adjusted before display — never price from raw
  stored reserves (stale from `lastAccrualTs`).
- Signing is server-side only: API routes (`/api/trade`, `/api/lp`,
  `/api/create`, `/api/position`, `/api/quote`) act for the built-in
  demo account, whose key is loaded from `BUILDER_KEY_PATH` (see
  `.env.example`) and never reaches the browser.
- Buys quote with the SDK's `estimateSwapOutput` (1% slippage guard);
  sells use the disclosed 80%-of-spot min-out bound.
- Every send uses the polling-confirm patch in `src/lib/confirm.ts` —
  websocket confirmation does not survive this workspace's egress
  proxy; HTTPS polling does.
- `send.*` amounts: `swap` / `redeemPair` take raw 6-dp units;
  `depositLiquidity` / `createMarket` seeding take whole mUSDC.
