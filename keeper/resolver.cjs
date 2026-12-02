// resolver.cjs — SolOdds keeper, resolve+claim step (split from
// keeper-v1.cjs, Day 4). One run sweeps the registry for markets whose
// endTs has passed and whose resolution is still null, and for each:
// reads the price (one read = the logged evidence AND the value the
// rule is applied to), resolves under the published rule, records the
// resolution in the registry, then claims LP residuals — two-step:
// residuals pay outcome tokens, then claimWinnings converts the winning
// side at exactly 1:1 (the pattern proven 2026-11-30 / 2026-12-02).
//
// It only ever touches markets listed in the registry (keeper- and
// UI-created; both are authored by this wallet, which is their market
// authority). Markets with no published rule in the registry are never
// resolved here — inventing a rule after the fact would break the
// registry's honesty standard (see BUILD-DAY3 §7).
//
// Run (from repo/keeper/):
//   node -r ./polling-confirm.cjs resolver.cjs
// Safe to run any time: with nothing due it prints so and exits 0.
// Wallet: BUILDER_KEY_PATH (see keeper-common). Devnet only.
//
// RESOLVER_SKIP_CLAIM=1 resolves and records as usual but leaves the LP
// claim unexecuted, so the claim can be exercised through another path
// (the app's /api/trade claimLp — used for the Day 5 LP-through-the-app
// proof, BUILD-DAY5-2026-12-02.md). Default (unset) behavior is
// unchanged: resolve + claim in one run.
const { PublicKey } = require("@solana/web3.js");
const {
  makeStepKit,
  readSolPrice,
  loadRegistry,
  saveRegistry,
  setup,
} = require("./keeper-common.cjs");

const SETTLE_MARGIN_SECS = 5; // same +5s margin the v1 cycle waited out
const SKIP_CLAIM = process.env.RESOLVER_SKIP_CLAIM === "1";

async function main() {
  const { kp, client, solBal, tokBal, usdcBal } = setup();
  const { step, summarize, record } = makeStepKit("KEEPER RESOLVER");

  console.log(`keeper wallet ${kp.publicKey.toBase58()}`);
  console.log(`start: ${await solBal()} SOL · ${await usdcBal()} mUSDC`);

  const reg = loadRegistry();
  const now = Math.floor(Date.now() / 1000);
  const due = reg.markets.filter(
    (e) => e.resolution === null && e.endTs + SETTLE_MARGIN_SECS <= now,
  );
  const pending = reg.markets.filter((e) => e.resolution === null).length;
  console.log(
    `registry: ${reg.markets.length} entries, ${pending} unresolved, ${due.length} due for resolution`,
  );
  if (due.length === 0) {
    console.log("nothing due — no expired unresolved registry markets; exiting without action.");
    return summarize(0);
  }

  for (const entry of due) {
    const market = new PublicKey(entry.marketPda);
    console.log(`\n--- market ${entry.marketId} (${entry.marketPda}) "${entry.question}" ---`);

    const acct = await client.fetchMarket(market).catch(() => null);
    if (!acct) {
      record(`market ${entry.marketId} fetch`, "FAIL", "market account not found on-chain; skipped");
      continue;
    }

    let winningSide = null;
    if (acct.resolved || acct.winningSide !== 0) {
      // Already resolved on-chain (should not happen for our markets —
      // this wallet is the only resolver — but never double-resolve).
      winningSide = acct.winningSide === 1 ? "yes" : "no";
      record(
        `market ${entry.marketId} resolve`,
        "PASS",
        `already resolved on-chain (winningSide=${winningSide}); registry evidence not backfilled — no price read was taken by this run`,
      );
    } else {
      if (!entry.strike || entry.strike.direction !== "above") {
        record(
          `market ${entry.marketId} resolve`,
          "FAIL",
          "registry entry has no applicable published strike rule; skipped (never invent a rule)",
        );
        continue;
      }
      let price = null;
      const read = await step(`market ${entry.marketId} price read (resolution)`, async () => {
        price = await readSolPrice();
        return `SOL/USD $${price.price} source="${price.source}" sourceTs=${price.sourceTs} readAt=${price.readAt}`;
      });
      if (!read || !price) {
        record(`market ${entry.marketId} resolve`, "FAIL", "price source unreachable; left unresolved for the next run");
        continue;
      }
      winningSide = price.price > entry.strike.thresholdUsd ? "yes" : "no";
      let resolveSig = null;
      const resolved = await step(`market ${entry.marketId} resolveMarket (${winningSide})`, async () => {
        resolveSig = await client.send.resolveMarket(market, winningSide);
        const m = await client.fetchMarket(market);
        return `sig=${resolveSig} winningSide=${m.winningSide} (rule: price $${price.price} vs strike $${entry.strike.thresholdUsd})`;
      });
      if (!resolved || !resolveSig) continue;

      await step(`market ${entry.marketId} record resolution in registry`, async () => {
        const fresh = loadRegistry();
        const e2 = fresh.markets.find((x) => x.marketPda === entry.marketPda);
        if (!e2) throw new Error("registry entry not found");
        e2.resolution = {
          winningSide,
          evidencePrice: price.price,
          evidenceTs: price.readAt,
          resolveTx: resolveSig,
          resolvedAt: Math.floor(Date.now() / 1000),
        };
        saveRegistry(fresh);
        return `resolution recorded for marketId=${entry.marketId}`;
      });
    }

    if (SKIP_CLAIM) {
      record(
        `market ${entry.marketId} claimLpResiduals`,
        "SKIP",
        "RESOLVER_SKIP_CLAIM=1 — LP claim deliberately left for the app's /api/trade claimLp path",
      );
      continue;
    }

    // Claim LP residuals — two-step (see header). Guarded per step: a
    // market where this wallet holds no LP position fails plainly and
    // does not stop the sweep.
    await step(`market ${entry.marketId} claimLpResiduals`, async () => {
      const before = await usdcBal();
      const sig = await client.send.claimLpResiduals(market);
      const yes = await tokBal(client.yesMint(market));
      const no = await tokBal(client.noMint(market));
      return `sig=${sig} usdc ${before} -> ${await usdcBal()} residualTokens yes=${yes} no=${no}`;
    });
    await step(`market ${entry.marketId} claimWinnings (residual winning side)`, async () => {
      const winMint = winningSide === "yes" ? client.yesMint(market) : client.noMint(market);
      const held = await tokBal(winMint);
      if (!(held > 0)) return `no winning-side residual tokens held; nothing to convert`;
      const before = await usdcBal();
      const sig = await client.send.claimWinnings(market);
      return `sig=${sig} converted ${held} ${winningSide.toUpperCase()} usdc ${before} -> ${await usdcBal()}`;
    });
  }

  console.log(`\nend: ${await solBal()} SOL · ${await usdcBal()} mUSDC`);
  summarize(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
