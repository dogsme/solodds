// keeper-common.cjs — shared modules for the SolOdds keeper entry
// scripts (factory.cjs, resolver.cjs; keeper-v1.cjs predates the split
// and stays self-contained). Extracted verbatim from the proven
// keeper-v1.cjs cycle of 2026-12-02 (BUILD-DAY3) — same price source,
// same registry handling, same client setup.
//
// Run any entry script with the keeper-local polling-confirm preload:
//   node -r ./polling-confirm.cjs factory.cjs
//   node -r ./polling-confirm.cjs resolver.cjs
// The preload must patch the SAME @solana/web3.js module instance the
// script loads (see polling-confirm.cjs header). Wallet: BUILDER_KEY_PATH
// env, default ../../builder-wallet.json (0600, outside the repo).
// Devnet only.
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
// 2026-12-02). Recorded in registry entries for reference; the reads use
// CoinGecko because the Hermes price endpoints returned "unauthorized"
// from this host (disclosed in keeper-v1.cjs and BUILD-DAY3).
const PYTH_SOL_USD_FEED =
  "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- step bookkeeping (same record/step/summarize pattern as v1) -----
function makeStepKit(label) {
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
  function summarize(code) {
    console.log(`\n=== ${label} SUMMARY ===`);
    for (const r of results) console.log(`${r.status}  ${r.step}  ::  ${r.detail}`);
    process.exit(code);
  }
  return { results, record, step, summarize };
}

// --- price source (CoinGecko, disclosed — see header) ----------------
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

// --- registry ---------------------------------------------------------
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

// --- client setup -----------------------------------------------------
function setup() {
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
  return { conn, kp, client, solBal, tokBal, usdcBal };
}

module.exports = {
  RPC,
  PROGRAM_ID,
  USDC_MINT,
  WALLET_FILE,
  REGISTRY_FILE,
  PYTH_SOL_USD_FEED,
  sleep,
  makeStepKit,
  readSolPrice,
  loadRegistry,
  saveRegistry,
  setup,
};
