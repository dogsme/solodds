// Server-side trading for the built-in DEMO account.
//
// The demo account is the builder wallet (devnet only). Its keypair is
// loaded from the file named by the BUILDER_KEY_PATH env var (default:
// the 0600 file two directories above the app, OUTSIDE this repo). The
// key is read only in this server module: it is never copied into the
// repo, never logged, and never sent to the client — API routes return
// signatures and balances, never key material.
//
// Every send goes through a Connection patched with the polling
// confirmation helper (lib/confirm.ts): this VM's egress proxy breaks
// websocket confirmation, HTTPS polling works — the exact pattern proven
// end-to-end on devnet 2026-11-30 (quickstart-run/lifecycle.cjs).
//
// Quotes: buys use the SDK's estimateSwapOutput on accrual-adjusted
// reserves (the lifecycle pattern). Sells use the proven conservative
// spot bound — minOut = 80% of the rescaled spot-price value of the
// input — because the vendored quoteSwap helpers are not available in
// this workspace (their only known source sits in a study note we do
// not open; see BUILD-DAY1/DAY2 logs). The bound is disclosed here and
// in the UI footnote rather than hidden.

import { promises as fs } from "fs";
import path from "path";
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, mapAnchorError, type MarketAccount } from "@pm-amm/sdk";
import {
  estimateSwapOutput,
  i80f48ToNumber,
  priceFromReserves,
} from "@pm-amm/sdk/math";
import { COLLATERAL_MINT, PM_AMM_PROGRAM_ID, RPC_URL } from "./config";
import { applyPollingConfirm } from "./confirm";
import type { RegistryEntry } from "./markets";

/** Fixed one-tap demo trade size: 5 mUSDC (raw micro units). */
export const DEMO_TRADE_MICRO = 5_000_000;

export type TradeAction =
  | "buyYes"
  | "buyNo"
  | "sellYes"
  | "sellNo"
  | "redeemPair"
  | "claimWinnings"
  | "claimLp";

export interface Position {
  /** Demo account (builder wallet) pubkey — public, safe to display. */
  account: string;
  sol: number;
  musdc: number;
  /** Outcome-token balances for this market, whole tokens. */
  yes: number;
  no: number;
  /** LP shares held on this market, whole mUSDC-equivalent (see getLpPosition). */
  lpShares: number;
  /** Collateral the demo account has deposited as LP on this market, whole mUSDC. */
  lpDeposited: number;
}

export interface LpPositionInfo {
  /** LP shares, whole units: on-chain shares are i80f48 fixed point over µUSDC. */
  shares: number;
  /** Collateral deposited, whole mUSDC (on-chain value is raw µUSDC). */
  deposited: number;
}

/**
 * The demo account's LP position on one market, read from the on-chain
 * LpPosition PDA (null position → zeros). Denominations verified against
 * chain state 2026-12-02: a 50 mUSDC seed reads back as shares
 * i80f48→50,000,000 µUSDC (= 50 whole) and collateralDeposited
 * 50,000,000 raw (= 50 whole).
 */
export async function getLpPosition(marketId: string): Promise<LpPositionInfo> {
  const { client, keypair } = await getTrader();
  const pda = marketPdaFor(client, marketId);
  const pos = await client.fetchLpPosition(pda, keypair.publicKey).catch(() => null);
  if (!pos) return { shares: 0, deposited: 0 };
  return {
    shares: i80f48ToNumber(pos.shares) / 1e6,
    deposited: Number(pos.collateralDeposited.toString()) / 1e6,
  };
}

/** Demo account balances without a market context (traction page). */
export async function getDemoBalances(): Promise<{
  account: string;
  sol: number;
  musdc: number;
}> {
  const { connection, keypair } = await getTrader();
  const [solLamports, musdc] = await Promise.all([
    connection.getBalance(keypair.publicKey),
    tokenBalance(connection, new PublicKey(COLLATERAL_MINT), keypair.publicKey),
  ]);
  return {
    account: keypair.publicKey.toBase58(),
    sol: solLamports / LAMPORTS_PER_SOL,
    musdc: musdc.ui,
  };
}

interface Trader {
  client: PmAmmClient;
  connection: Connection;
  keypair: Keypair;
}

/** Plain reason surfaced by the API when demo trading is unavailable. */
export const DEMO_TRADING_UNAVAILABLE_REASON =
  "Demo trading is not enabled on this deployment.";

let cached: Trader | null = null;
let loadFailed = false;

/**
 * Lazy, total demo-trader loader: returns the trader, or null when the
 * demo key file is missing/unreadable (e.g. a hosted deployment with no
 * BUILDER_KEY_PATH file). Never throws — callers decide how to degrade.
 * The failure is cached: the key file does not appear mid-process.
 */
export async function getDemoTrader(): Promise<Trader | null> {
  if (cached) return cached;
  if (loadFailed) return null;
  try {
    const keyPath =
      process.env.BUILDER_KEY_PATH ??
      path.resolve(process.cwd(), "..", "..", "builder-wallet.json");
    const secret = JSON.parse(await fs.readFile(keyPath, "utf8")) as number[];
    const keypair = Keypair.fromSecretKey(Uint8Array.from(secret));
    const connection = applyPollingConfirm(new Connection(RPC_URL, "confirmed"));
    const provider = new AnchorProvider(connection, new Wallet(keypair), {
      commitment: "confirmed",
    });
    const client = PmAmmClient.fromProvider(
      provider,
      new PublicKey(PM_AMM_PROGRAM_ID),
      new PublicKey(COLLATERAL_MINT),
    );
    cached = { client, connection, keypair };
    return cached;
  } catch {
    loadFailed = true;
    return null;
  }
}

/** True when the demo key file loaded and server-side trading can run. */
export async function demoTradingAvailable(): Promise<boolean> {
  return (await getDemoTrader()) !== null;
}

async function getTrader(): Promise<Trader> {
  const trader = await getDemoTrader();
  if (!trader) throw new Error(DEMO_TRADING_UNAVAILABLE_REASON);
  return trader;
}

function marketPdaFor(client: PmAmmClient, marketId: string): PublicKey {
  let id: bigint;
  try {
    id = BigInt(marketId);
  } catch {
    throw new Error(`Invalid market id: ${marketId}`);
  }
  return client.marketPda(id);
}

async function tokenBalance(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey,
): Promise<{ ui: number; raw: bigint }> {
  try {
    const v = await connection.getTokenAccountBalance(
      getAssociatedTokenAddressSync(mint, owner),
    );
    return { ui: Number(v.value.uiAmount ?? 0), raw: BigInt(v.value.amount) };
  } catch {
    return { ui: 0, raw: 0n };
  }
}

/** Accrual-adjusted reserves in µUSDC — identical math to lifecycle.cjs. */
function marketStateMicro(account: MarketAccount) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = account.endTs.toNumber();
  const lZero = i80f48ToNumber(account.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - account.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(account.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(account.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff), endTs };
}

function plainError(e: unknown): Error {
  const mapped = mapAnchorError(e);
  if (mapped && mapped.name) {
    return new Error(`pm-AMM error ${mapped.code} (${mapped.name}): ${mapped.msg}`);
  }
  return e instanceof Error ? e : new Error(String(e));
}

export async function getPosition(marketId: string): Promise<Position> {
  const { client, connection, keypair } = await getTrader();
  const pda = marketPdaFor(client, marketId);
  const [solLamports, musdc, yes, no, lp] = await Promise.all([
    connection.getBalance(keypair.publicKey),
    tokenBalance(connection, new PublicKey(COLLATERAL_MINT), keypair.publicKey),
    tokenBalance(connection, client.yesMint(pda), keypair.publicKey),
    tokenBalance(connection, client.noMint(pda), keypair.publicKey),
    getLpPosition(marketId),
  ]);
  return {
    account: keypair.publicKey.toBase58(),
    sol: solLamports / LAMPORTS_PER_SOL,
    musdc: musdc.ui,
    yes: yes.ui,
    no: no.ui,
    lpShares: lp.shares,
    lpDeposited: lp.deposited,
  };
}

export interface BuyQuote {
  side: "yes" | "no";
  amountIn: number; // whole mUSDC
  /** Estimated outcome tokens received, whole tokens. */
  estOut: number;
  /** minOut actually enforced on-chain (estimate minus 1% slippage guard). */
  minOut: number;
  /** Accrual-aware price of the side being bought, in [0, 1]. */
  price: number;
}

export async function getBuyQuote(
  marketId: string,
  side: "yes" | "no",
): Promise<BuyQuote> {
  const { client } = await getTrader();
  const pda = marketPdaFor(client, marketId);
  const account = await client.fetchMarket(pda);
  if (!account) throw new Error(`Market ${marketId} not found`);
  const st = marketStateMicro(account);
  // Lifecycle pattern: quote on 98% of the input (the 2% swap fee),
  // enforce 99% of the estimate as minOut.
  const { output } = estimateSwapOutput(
    st.x,
    st.y,
    st.lEff,
    DEMO_TRADE_MICRO * 0.98,
    side,
  );
  return {
    side,
    amountIn: DEMO_TRADE_MICRO / 1e6,
    estOut: output / 1e6,
    minOut: Math.floor(output * 0.99) / 1e6,
    price: side === "yes" ? st.price : 1 - st.price,
  };
}

export interface TradeResult {
  signatures: string[];
  detail: string;
  position: Position;
}

export async function executeTrade(
  marketId: string,
  action: TradeAction,
): Promise<TradeResult> {
  const { client, connection, keypair } = await getTrader();
  const pda = marketPdaFor(client, marketId);
  const account = await client.fetchMarket(pda);
  if (!account) throw new Error(`Market ${marketId} not found`);
  const signatures: string[] = [];
  let detail = "";

  try {
    if (action === "buyYes" || action === "buyNo") {
      const side = action === "buyYes" ? "yes" : "no";
      const musdc = await tokenBalance(
        connection,
        new PublicKey(COLLATERAL_MINT),
        keypair.publicKey,
      );
      if (musdc.raw < BigInt(DEMO_TRADE_MICRO)) {
        throw new Error(
          `Demo account holds ${musdc.ui} mUSDC — less than the ${DEMO_TRADE_MICRO / 1e6} mUSDC demo trade size.`,
        );
      }
      const quote = await getBuyQuote(marketId, side);
      const sig = await client.send.swap(
        pda,
        side === "yes" ? "usdcToYes" : "usdcToNo",
        DEMO_TRADE_MICRO,
        Math.floor(quote.minOut * 1e6),
      );
      signatures.push(sig);
      detail = `Bought ≈${quote.estOut.toFixed(4)} ${side.toUpperCase()} for ${quote.amountIn} mUSDC (min-out enforced: ${quote.minOut.toFixed(4)}).`;
    } else if (action === "sellYes" || action === "sellNo") {
      const side = action === "sellYes" ? "yes" : "no";
      const mint = side === "yes" ? client.yesMint(pda) : client.noMint(pda);
      const bal = await tokenBalance(connection, mint, keypair.publicKey);
      if (bal.raw <= 0n) throw new Error(`No ${side.toUpperCase()} tokens to sell.`);
      const st = marketStateMicro(account);
      const spot = side === "yes" ? st.price : 1 - st.price;
      // Conservative spot bound (see header): 80% of spot value.
      const minOut = Math.floor(Number(bal.raw) * spot * 0.8);
      const sig = await client.send.swap(
        pda,
        side === "yes" ? "yesToUsdc" : "noToUsdc",
        Number(bal.raw),
        minOut,
      );
      signatures.push(sig);
      detail = `Sold all ${bal.ui} ${side.toUpperCase()} (spot ${(spot * 100).toFixed(1)}%, min-out bound ${(minOut / 1e6).toFixed(4)} mUSDC = 80% of spot value).`;
    } else if (action === "redeemPair") {
      const yes = await tokenBalance(connection, client.yesMint(pda), keypair.publicKey);
      const no = await tokenBalance(connection, client.noMint(pda), keypair.publicKey);
      const pairs = yes.raw < no.raw ? yes.raw : no.raw;
      if (pairs <= 0n) {
        throw new Error("No complete YES+NO pairs to redeem (need both sides).");
      }
      const sig = await client.send.redeemPair(pda, Number(pairs));
      signatures.push(sig);
      detail = `Redeemed ${Number(pairs) / 1e6} YES+NO pairs for ${Number(pairs) / 1e6} mUSDC (pairs pay exactly 1:1).`;
    } else if (action === "claimWinnings") {
      if (!account.resolved && account.winningSide === 0) {
        throw new Error("Market is not resolved yet — nothing to claim.");
      }
      const winMint =
        account.winningSide === 1 ? client.yesMint(pda) : client.noMint(pda);
      const bal = await tokenBalance(connection, winMint, keypair.publicKey);
      if (bal.raw <= 0n) {
        throw new Error("Demo account holds no winning tokens on this market.");
      }
      const sig = await client.send.claimWinnings(pda);
      signatures.push(sig);
      detail = `Claimed ${bal.ui} winning ${account.winningSide === 1 ? "YES" : "NO"} for ${bal.ui} mUSDC (winnings pay exactly 1:1).`;
    } else if (action === "claimLp") {
      // Two-step claim (proven 2026-11-30): LP residuals are paid in
      // OUTCOME TOKENS, not USDC; a second claimWinnings converts the
      // winning side at exactly 1:1.
      const sig1 = await client.send.claimLpResiduals(pda);
      signatures.push(sig1);
      detail = `LP residuals claimed (paid in outcome tokens, tx 1).`;
      if (account.winningSide !== 0) {
        const winMint =
          account.winningSide === 1 ? client.yesMint(pda) : client.noMint(pda);
        const bal = await tokenBalance(connection, winMint, keypair.publicKey);
        if (bal.raw > 0n) {
          const sig2 = await client.send.claimWinnings(pda);
          signatures.push(sig2);
          detail += ` Converted ${bal.ui} winning-side residuals to mUSDC at 1:1 (tx 2).`;
        }
      }
    } else {
      throw new Error(`Unknown action: ${action as string}`);
    }
  } catch (e) {
    throw plainError(e);
  }

  const position = await getPosition(marketId);
  return { signatures, detail, position };
}

// ---------------------------------------------------------------------------
// LP deposits (Day 5). The demo account adds liquidity to a live market
// from the market page's LP section — the same program call the create
// flow uses to seed (client.send.depositLiquidity takes whole mUSDC).
// Shares land in the account's on-chain LpPosition PDA and are read back
// by getLpPosition. Withdrawal before resolution is not exposed in the
// UI: the proven exit path for our markets is resolve → claimLp (the
// two-step claim in executeTrade), and inventing an unproven withdraw
// flow on the last build day would break the evidence standard.

/** Sanity cap on one UI LP deposit, whole mUSDC (same cap as the create seed). */
export const MAX_LP_DEPOSIT_MUSDC = 200;

export interface LpDepositResult {
  signatures: string[];
  detail: string;
  position: Position;
}

export async function depositLiquidityToMarket(
  marketId: string,
  amountMusdc: number,
): Promise<LpDepositResult> {
  if (!Number.isFinite(amountMusdc) || amountMusdc <= 0 || amountMusdc > MAX_LP_DEPOSIT_MUSDC) {
    throw new Error(`LP deposit must be between 0 and ${MAX_LP_DEPOSIT_MUSDC} mUSDC.`);
  }
  const { client, connection, keypair } = await getTrader();
  const pda = marketPdaFor(client, marketId);
  const account = await client.fetchMarket(pda);
  if (!account) throw new Error(`Market ${marketId} not found`);
  const now = Math.floor(Date.now() / 1000);
  if (account.resolved || account.winningSide !== 0) {
    throw new Error("Market is already resolved — LP deposits are closed.");
  }
  if (account.endTs.toNumber() <= now) {
    throw new Error("Market has ended — LP deposits are closed.");
  }
  const musdc = await tokenBalance(
    connection,
    new PublicKey(COLLATERAL_MINT),
    keypair.publicKey,
  );
  if (musdc.raw < BigInt(Math.round(amountMusdc * 1e6))) {
    throw new Error(
      `Demo account holds ${musdc.ui} mUSDC — less than the ${amountMusdc} mUSDC deposit.`,
    );
  }
  try {
    const sig = await client.send.depositLiquidity(pda, amountMusdc);
    const position = await getPosition(marketId);
    return {
      signatures: [sig],
      detail: `Deposited ${amountMusdc} mUSDC as LP. Demo account now holds ${position.lpShares} LP shares on this market (${position.lpDeposited} mUSDC deposited in total).`,
      position,
    };
  } catch (e) {
    throw plainError(e);
  }
}

// ---------------------------------------------------------------------------
// Create-a-market (Day 4). The demo account creates a SOL price market,
// seeds it with LP liquidity, and publishes the registry entry — the same
// proven flow the keeper runs (createMarket + depositLiquidity, see
// repo/keeper/keeper-v1.cjs), driven from the /create UI instead.
//
// Resolution honesty: the published rule names the source actually read
// at resolution time. The keeper resolves these markets by reading the
// CoinGecko SOL/USD spot at endTs (the Pyth Hermes price endpoints
// returned "unauthorized" from this host on 2026-12-02; the SOL/USD feed
// id is recorded in the entry for reference, exactly as the keeper does).
//
// Note on the registry writer: repo/docs/REGISTRY.md (frozen Day 1) says
// "the keeper is the only writer", but the same format reserves
// category "user" for markets "created from the app UI" — this function
// writes exactly that shape, with createdBy = the demo account pubkey
// (which is also the market authority and the resolver of record). The
// deviation from the frozen doc's writer line is recorded in
// BUILD-DAY4-2026-12-02.md.

/** On-chain minimum market duration (300 s reverts with Anchor 6012). */
export const MIN_DURATION_SECS = 600;
/** Sanity cap so a typo cannot lock the demo seed for a month-plus. */
export const MAX_DURATION_SECS = 30 * 24 * 3600;
/** Sanity cap on the UI seed, in whole mUSDC (the keeper seeds 50). */
export const MAX_SEED_MUSDC = 200;

const PYTH_SOL_USD_FEED =
  "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

const REGISTRY_PATH = path.resolve(process.cwd(), "..", "registry", "markets.json");

async function appendRegistryEntry(entry: RegistryEntry): Promise<void> {
  let reg: { version: number; updatedAt: number; markets: RegistryEntry[] } = {
    version: 1,
    updatedAt: 0,
    markets: [],
  };
  try {
    const parsed = JSON.parse(await fs.readFile(REGISTRY_PATH, "utf8")) as typeof reg;
    if (Array.isArray(parsed.markets)) reg = parsed;
  } catch {
    // No readable registry yet — start from the empty frozen shape.
  }
  reg.markets.push(entry);
  reg.updatedAt = Math.floor(Date.now() / 1000);
  await fs.writeFile(REGISTRY_PATH, JSON.stringify(reg, null, 2) + "\n");
}

export interface CreateUserMarketInput {
  question: string;
  strikeUsd: number;
  durationSecs: number;
  seedMusdc: number;
}

export interface CreateUserMarketResult {
  marketId: string;
  marketPda: string;
  endTs: number;
  signatures: string[];
  detail: string;
  registryEntry: RegistryEntry;
  position: Position;
}

export async function createUserMarket(
  input: CreateUserMarketInput,
): Promise<CreateUserMarketResult> {
  const question = (input.question ?? "").trim();
  if (!question) throw new Error("Question is required.");
  if (Buffer.byteLength(question, "utf8") > 64) {
    throw new Error(
      "Question is too long: the on-chain market name is capped at 64 bytes.",
    );
  }
  const { strikeUsd, durationSecs, seedMusdc } = input;
  if (!Number.isFinite(strikeUsd) || strikeUsd <= 0) {
    throw new Error("Strike must be a positive USD price.");
  }
  if (
    !Number.isInteger(durationSecs) ||
    durationSecs < MIN_DURATION_SECS ||
    durationSecs > MAX_DURATION_SECS
  ) {
    throw new Error(
      `Duration must be between ${MIN_DURATION_SECS}s (the program minimum) and ${MAX_DURATION_SECS}s.`,
    );
  }
  if (!Number.isFinite(seedMusdc) || seedMusdc <= 0 || seedMusdc > MAX_SEED_MUSDC) {
    throw new Error(`Seed must be between 0 and ${MAX_SEED_MUSDC} mUSDC.`);
  }

  const { client, connection, keypair } = await getTrader();
  const musdc = await tokenBalance(
    connection,
    new PublicKey(COLLATERAL_MINT),
    keypair.publicKey,
  );
  if (musdc.raw < BigInt(Math.round(seedMusdc * 1e6))) {
    throw new Error(
      `Demo account holds ${musdc.ui} mUSDC — less than the ${seedMusdc} mUSDC seed.`,
    );
  }

  const signatures: string[] = [];
  let created: { marketId: number; marketPda: string; signature: string };
  try {
    created = await client.send.createMarket({
      name: question,
      durationSecs,
      initialPriceBps: 5000,
    });
    signatures.push(created.signature);
    const pda = new PublicKey(created.marketPda);
    const seedSig = await client.send.depositLiquidity(pda, seedMusdc);
    signatures.push(seedSig);
    const account = await client.fetchMarket(pda);
    if (!account) throw new Error("Created market could not be read back.");
    const endTs = account.endTs.toNumber();

    const entry: RegistryEntry = {
      marketPda: created.marketPda,
      marketId: String(created.marketId),
      question,
      category: "user",
      resolutionRule: `YES if the CoinGecko SOL/USD price at endTs is above $${strikeUsd}; otherwise NO.`,
      resolutionSource: "CoinGecko SOL/USD spot (api.coingecko.com) read at endTs",
      pythFeedId: PYTH_SOL_USD_FEED,
      strike: { asset: "SOL", thresholdUsd: strikeUsd, direction: "above" },
      endTs,
      createdBy: keypair.publicKey.toBase58(),
      resolution: null,
    };
    await appendRegistryEntry(entry);

    const position = await getPosition(entry.marketId);
    return {
      marketId: entry.marketId,
      marketPda: entry.marketPda,
      endTs,
      signatures,
      detail: `Created market ${entry.marketId} ("${question}") and seeded ${seedMusdc} mUSDC. The demo account is the creator and earns the pm-AMM's built-in 50% creator share of the 2% swap fee. Resolution rule published to the registry: ${entry.resolutionRule}`,
      registryEntry: entry,
      position,
    };
  } catch (e) {
    throw plainError(e);
  }
}
