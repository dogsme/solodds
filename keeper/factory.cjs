// factory.cjs — SolOdds keeper, create step (split from keeper-v1.cjs,
// Day 4). One run does exactly: price read -> create one rolling SOL
// price market -> seed LP -> publish the registry entry. It does NOT
// wait for expiry and does NOT resolve — that is resolver.cjs, so the
// two steps can be scheduled independently (see README "Scheduling").
//
// The keeper creates/seeds only. It never trades against its own
// markets and manufactures no volume.
//
// Run (from repo/keeper/):
//   node -r ./polling-confirm.cjs factory.cjs
// Optional env: DURATION_SECS (default 660, >= 600 on-chain minimum),
// SEED_MUSDC (default 50). Wallet: BUILDER_KEY_PATH (see keeper-common).
const { PublicKey } = require("@solana/web3.js");
const {
  PYTH_SOL_USD_FEED,
  makeStepKit,
  readSolPrice,
  loadRegistry,
  saveRegistry,
  setup,
} = require("./keeper-common.cjs");

const DURATION_SECS = Number(process.env.DURATION_SECS || 660);
const SEED_MUSDC = Number(process.env.SEED_MUSDC || 50);

async function main() {
  if (!Number.isInteger(DURATION_SECS) || DURATION_SECS < 600) {
    console.error(`DURATION_SECS must be an integer >= 600 (got ${process.env.DURATION_SECS})`);
    process.exit(1);
  }
  const { kp, client, solBal, usdcBal } = setup();
  const { step, summarize } = makeStepKit("KEEPER FACTORY");

  console.log(`keeper wallet ${kp.publicKey.toBase58()}`);
  console.log(`start: ${await solBal()} SOL · ${await usdcBal()} mUSDC`);

  // 1. Price read (creation). One single read: it is both the logged
  //    evidence and the value the strike is computed from — they cannot
  //    diverge. If the source is unreachable, stop plainly.
  let price1 = null;
  const read1 = await step("price read (creation)", async () => {
    price1 = await readSolPrice();
    return `SOL/USD $${price1.price} source="${price1.source}" sourceTs=${price1.sourceTs} readAt=${price1.readAt}`;
  });
  if (!read1 || !price1) { console.log("ABORT: price source unreachable at creation"); return summarize(1); }
  const strike = Math.round(price1.price);

  // 2. Create the rolling market.
  let market = null;
  let marketId = null;
  const created = await step(`createMarket (${DURATION_SECS}s)`, async () => {
    const endTs = Math.floor(Date.now() / 1000) + DURATION_SECS;
    const endLabel = new Date(endTs * 1000).toISOString().slice(11, 16);
    const name = `SOL above $${strike} at ${endLabel} UTC?`;
    if (Buffer.byteLength(name, "utf8") > 64) throw new Error("name exceeds 64 bytes");
    const r = await client.send.createMarket({
      name,
      durationSecs: DURATION_SECS,
      initialPriceBps: 5000,
    });
    market = new PublicKey(r.marketPda);
    marketId = String(r.marketId);
    return `name="${name}" marketId=${r.marketId} pda=${r.marketPda} sig=${r.signature} endTs=${endTs}`;
  });
  if (!created || !market) { console.log("ABORT: no market"); return summarize(1); }
  const acct = await client.fetchMarket(market);
  const endTs = acct.endTs.toNumber();

  // 3. Seed LP liquidity.
  await step(`seed liquidity (depositLiquidity ${SEED_MUSDC} mUSDC)`, async () => {
    const sig = await client.send.depositLiquidity(market, SEED_MUSDC);
    return `sig=${sig} usdc=${await usdcBal()}`;
  });

  // 4. Publish the registry entry (frozen format, repo/docs/REGISTRY.md).
  await step("publish registry entry", async () => {
    const reg = loadRegistry();
    const endLabel = new Date(endTs * 1000).toISOString().slice(11, 16);
    reg.markets.push({
      marketPda: market.toBase58(),
      marketId,
      question: `SOL above $${strike} at ${endLabel} UTC?`,
      category: "price",
      resolutionRule: `YES if the CoinGecko SOL/USD price at endTs is above $${strike}; otherwise NO.`,
      resolutionSource: "CoinGecko SOL/USD spot (api.coingecko.com) read at endTs",
      pythFeedId: PYTH_SOL_USD_FEED,
      strike: { asset: "SOL", thresholdUsd: strike, direction: "above" },
      endTs,
      createdBy: "keeper",
      resolution: null,
    });
    saveRegistry(reg);
    return `registry now has ${reg.markets.length} entr${reg.markets.length === 1 ? "y" : "ies"}; marketId=${marketId}`;
  });

  console.log(`end: ${await solBal()} SOL · ${await usdcBal()} mUSDC`);
  console.log(`market ${marketId} expires at endTs=${endTs}; resolver.cjs picks it up after that.`);
  summarize(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
