// keeper-v1.cjs — SolOdds keeper v1: ONE full automatic market cycle.
//
//   create (rolling SOL price market) -> seed LP -> publish registry entry
//   -> wait for expiry -> resolve under the published rule -> claim LP
//   residuals (two-step: residuals pay outcome tokens, then claimWinnings
//   converts the winning side 1:1 — the pattern proven 2026-11-30).
//
// The keeper creates/seeds/resolves only. It never trades against its own
// markets and manufactures no volume.
//
// PRICE SOURCE (disclosed): the published rule names the source actually
// read. The concept's first choice is Pyth Hermes, but on 2026-12-02 the
// Hermes latest/historical price endpoints returned "unauthorized" from
// this host (the price_feeds directory endpoint works; the SOL/USD feed
// id is recorded in the registry entry for reference). Both price reads
// in this cycle therefore come from the CoinGecko spot endpoint, which
// answered normally, and the registry entry says so verbatim.
//
// Run (from repo/keeper/):
//   node -r ./polling-confirm.cjs keeper-v1.cjs
// The polling-confirm preload is mandatory in this VM: the egress proxy
// breaks websocket confirmations; HTTPS polling works (proven 2026-11-30).
// The preload is the keeper-local copy in this directory — it must patch
// the SAME @solana/web3.js module instance the keeper loads (see the
// header of polling-confirm.cjs for the two-instances failure mode).
// Wallet: BUILDER_KEY_PATH env, default ../../builder-wallet.json (0600,
// outside the repo). Devnet only.
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE =
  process.env.BUILDER_KEY_PATH ||
  path.resolve(__dirname, "..", "..", "builder-wallet.json");
const REGISTRY_FILE = path.resolve(__dirname, "..", "registry", "markets.json");

// Pyth SOL/USD feed id (from the Hermes price_feeds directory, reachable
// 2026-12-02). Recorded for reference; the reads below use CoinGecko
// because the Hermes price endpoints are unreachable from this host.
const PYTH_SOL_USD_FEED =
  "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

const DURATION_SECS = 660; // >= 600s on-chain minimum (300s reverts, 6012)
const SEED_MUSDC = 50;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function record(step, status, detail) {
  results.push({ step, status, detail });
  console.log(`[${status}] ${step} :: ${detail}`);
}
async function step(name, fn) {
  try {
    const detail = await fn();
    record(name, "PASS", detail);
    return detail;
  } catch (e) {
    let msg = (e && e.message ? e.message : String(e)).split("\n")[0].slice(0, 300);
    try {
      const { mapAnchorError } = require("@pm-amm/sdk");
      const mapped = mapAnchorError(e);
      if (mapped && mapped.name) msg += ` [${mapped.code} ${mapped.name}: ${mapped.msg}]`;
    } catch {}
    record(name, "FAIL", msg);
    return null;
  }
}

async function readSolPrice() {
  const url =
    "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true";
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const body = await res.json();
  const usd = body && body.solana && body.solana.usd;
  if (typeof usd !== "number" || !(usd > 0)) {
    throw new Error(`CoinGecko returned no usable SOL/USD price: ${JSON.stringify(body).slice(0, 200)}`);
  }
  return {
    price: usd,
    source: "CoinGecko SOL/USD spot (api.coingecko.com/api/v3/simple/price)",
    sourceTs: body.solana.last_updated_at || null,
    readAt: Math.floor(Date.now() / 1000),
  };
}

function loadRegistry() {
  try {
    const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, "utf8"));
    if (!Array.isArray(parsed.markets)) parsed.markets = [];
    return parsed;
  } catch {
    return { version: 1, updatedAt: 0, markets: [] };
  }
}
function saveRegistry(reg) {
  reg.updatedAt = Math.floor(Date.now() / 1000);
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(reg, null, 2) + "\n");
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))),
  );
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const solBal = async () => (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  const tokBal = async (mint) => {
    try {
      return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, kp.publicKey))).value.uiAmount);
    } catch { return 0; }
  };
  const usdcBal = () => tokBal(USDC_MINT);

  console.log(`keeper wallet ${kp.publicKey.toBase58()}`);
  console.log(`start: ${await solBal()} SOL · ${await usdcBal()} mUSDC`);

  // 1. Price read #1 (creation). If the source is unreachable, stop
  //    plainly — never substitute invented data. The SAME read sets the
  //    strike: the logged evidence and the number used never diverge.
  let price1 = null;
  const read1 = await step("price read #1 (creation)", async () => {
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

  // 5. Wait for expiry.
  await step("wait for expiry", async () => {
    for (;;) {
      const remaining = endTs - Math.floor(Date.now() / 1000);
      if (remaining <= -5) return `endTs=${endTs} reached (+5s settle margin)`;
      console.log(`  ... ${remaining}s remaining`);
      await sleep(Math.min((remaining + 5) * 1000, 30000));
    }
  });

  // 6. Price read #2 (resolution evidence) + resolve under the rule.
  //    Again one single read: it is both the logged evidence and the
  //    value the rule is applied to.
  let price2 = null;
  const read2 = await step("price read #2 (resolution)", async () => {
    price2 = await readSolPrice();
    return `SOL/USD $${price2.price} source="${price2.source}" sourceTs=${price2.sourceTs} readAt=${price2.readAt}`;
  });
  if (!read2 || !price2) { console.log("ABORT: price source unreachable at resolution; market left unresolved"); return summarize(1); }
  const winningSide = price2.price > strike ? "yes" : "no";
  let resolveSig = null;
  await step(`resolveMarket (${winningSide})`, async () => {
    resolveSig = await client.send.resolveMarket(market, winningSide);
    const m = await client.fetchMarket(market);
    return `sig=${resolveSig} winningSide=${m.winningSide} (rule: price $${price2.price} vs strike $${strike})`;
  });

  // 7. Fill in the registry resolution (auditable from the market page).
  if (resolveSig) {
    await step("record resolution in registry", async () => {
      const reg = loadRegistry();
      const entry = reg.markets.find((e) => e.marketPda === market.toBase58());
      if (!entry) throw new Error("registry entry not found");
      entry.resolution = {
        winningSide,
        evidencePrice: price2.price,
        evidenceTs: price2.readAt,
        resolveTx: resolveSig,
        resolvedAt: Math.floor(Date.now() / 1000),
      };
      saveRegistry(reg);
      return `resolution recorded for marketId=${marketId}`;
    });
  }

  // 8. Claim LP residuals — two-step: residuals pay outcome tokens, then
  //    claimWinnings converts the winning side at exactly 1:1.
  await step("claimLpResiduals", async () => {
    const before = await usdcBal();
    const sig = await client.send.claimLpResiduals(market);
    const yes = await tokBal(client.yesMint(market));
    const no = await tokBal(client.noMint(market));
    return `sig=${sig} usdc ${before} -> ${await usdcBal()} residualTokens yes=${yes} no=${no}`;
  });
  await step("claimWinnings (residual winning side)", async () => {
    const winMint = winningSide === "yes" ? client.yesMint(market) : client.noMint(market);
    const held = await tokBal(winMint);
    if (!(held > 0)) return `no winning-side residual tokens held; nothing to convert`;
    const before = await usdcBal();
    const sig = await client.send.claimWinnings(market);
    return `sig=${sig} converted ${held} ${winningSide.toUpperCase()} usdc ${before} -> ${await usdcBal()}`;
  });

  console.log(`end: ${await solBal()} SOL · ${await usdcBal()} mUSDC`);
  summarize(0);
}
function summarize(code) {
  console.log("\n=== KEEPER V1 SUMMARY ===");
  for (const r of results) console.log(`${r.status}  ${r.step}  ::  ${r.detail}`);
  process.exit(code);
}
main().catch((e) => { console.error(e); process.exit(1); });
