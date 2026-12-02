# keeper/ — market factory, resolver, health

Node **CJS** scripts (`.cjs` — `@anchor-lang/core` breaks raw Node ESM).
Run on a schedule during the hackathon; all devnet, all play money.

## Built

| Script | Job |
|---|---|
| `keeper-v1.cjs` | One full automatic cycle in a single run: price read → create rolling market (660 s) → seed 50 mUSDC → publish registry entry → wait → resolve under the published rule → claim LP residuals (two-step). First full cycle executed 2026-12-02 — see `BUILD-DAY3-2026-12-02.md` in the workspace root. Run: `node -r ./polling-confirm.cjs keeper-v1.cjs` |
| `factory.cjs` | **Create step** (split from v1, Day 4): price read → create one rolling market → seed → publish registry entry. Does not wait or resolve. Run: `node -r ./polling-confirm.cjs factory.cjs` (env: `DURATION_SECS` ≥ 600, `SEED_MUSDC`) |
| `resolver.cjs` | **Resolve step** (split from v1, Day 4): sweeps the registry for expired unresolved markets (keeper- and UI-created), resolves each under its published rule with a fresh price read as evidence, records the resolution, then claims LP residuals (two-step). Safe to run any time — with nothing due it says so and exits 0. Run: `node -r ./polling-confirm.cjs resolver.cjs` |
| `keeper-common.cjs` | Shared modules for `factory.cjs` / `resolver.cjs`: client setup, CoinGecko price read, registry load/save, step bookkeeping. (`keeper-v1.cjs` predates the split and stays self-contained.) |
| `polling-confirm.cjs` | Keeper-local copy of the proven polling-confirmation preload (identical logic to `quickstart-run/polling-confirm.cjs`). It must live here so it patches the same `@solana/web3.js` module instance the keeper loads. |

The price source is CoinGecko SOL/USD spot, disclosed in every registry
entry's `resolutionSource` (the Pyth Hermes price endpoints returned
"unauthorized" from this host on 2026-12-02; the Pyth feed id is
recorded in each entry for reference). The resolver only touches
markets listed in the registry — a market with no published rule is
never resolved by inventing one after the fact.

## Scheduling (NOT installed)

Day 4 scope deliberately installs **no** cron or daemon on this VM —
the two entry scripts are simply runnable on their own. On a host where
the keeper should run unattended, the natural schedule is cron:

```cron
# factory: open a fresh 11-minute market every 15 minutes
*/15 * * * *  cd /path/to/repo/keeper && node -r ./polling-confirm.cjs factory.cjs >> factory.log 2>&1
# resolver: sweep for expired markets every 2 minutes (no-ops when nothing is due)
*/2 * * * *   cd /path/to/repo/keeper && node -r ./polling-confirm.cjs resolver.cjs >> resolver.log 2>&1
```

`BUILDER_KEY_PATH` must point at the 0600 wallet file in the cron
environment. Any equivalent scheduler (systemd timers, a CI cron) works
the same way; the scripts are stateless between runs — all state lives
on-chain and in `repo/registry/markets.json`.

| Script (to build) | Job |
|---|---|
| `health.cjs` | Builder-wallet SOL/mUSDC balances, hourly faucet top-up, run log |
| `indexer.cjs` | Poll our market PDAs; append swap/position snapshots to JSONL for the traction page |

The builder wallet is a devnet-only keypair stored in a 0600 file
**outside** this repo (created Day 1 via the official pm-AMM quickstart).
It is the market authority: it creates markets and resolves the ones the
factory created, under the published Pyth rule. Never commit the key;
never point any of this at mainnet.
