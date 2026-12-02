// Server-side, read-only market data layer.
//
// Everything financial comes from chain state via the pm-AMM SDK's read-only
// client (the exact pattern proven on devnet 2026-11-30 in
// quickstart-run/readonly-check.cjs). The registry JSON only supplies the
// metadata that does not live on-chain (full question text, resolution rule,
// resolution evidence) — see repo/docs/REGISTRY.md. No wallet, no signing,
// no transactions anywhere in this module.

import { promises as fs } from "fs";
import path from "path";
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient, decodeName, type MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, poolValue, priceFromReserves } from "@pm-amm/sdk/math";
import { COLLATERAL_MINT, PM_AMM_PROGRAM_ID, RPC_URL } from "./config";

export type MarketStatus = "live" | "ended" | "resolved";

export interface RegistryEntry {
  marketPda: string;
  marketId: string;
  question: string;
  category: "price" | "event" | "user";
  resolutionRule: string;
  resolutionSource: string;
  pythFeedId: string | null;
  strike: { asset: string; thresholdUsd: number; direction: string } | null;
  endTs: number;
  createdBy: string;
  resolution: {
    winningSide: "yes" | "no";
    evidencePrice: number | null;
    evidenceTs: number;
    resolveTx: string;
    resolvedAt: number;
  } | null;
}

export interface MarketSummary {
  pda: string;
  marketId: string;
  /** Registry question when present, else the on-chain name. */
  question: string;
  status: MarketStatus;
  /** Accrual-aware YES price in [0, 1]; null when it cannot be computed. */
  yesPrice: number | null;
  endTs: number;
  startTs: number;
  resolved: boolean;
  /** 0 = unresolved, 1 = YES, 2 = NO (program convention). */
  winningSide: number;
  authority: string;
  registry: RegistryEntry | null;
}

function readOnlyClient(): PmAmmClient {
  const connection = new Connection(RPC_URL, "confirmed");
  return PmAmmClient.readOnly(
    connection,
    new PublicKey(PM_AMM_PROGRAM_ID),
    new PublicKey(COLLATERAL_MINT),
  );
}

async function loadRegistry(): Promise<RegistryEntry[]> {
  try {
    const file = path.join(process.cwd(), "..", "registry", "markets.json");
    const parsed = JSON.parse(await fs.readFile(file, "utf8")) as {
      markets?: RegistryEntry[];
    };
    return Array.isArray(parsed.markets) ? parsed.markets : [];
  } catch {
    return [];
  }
}

/** Registry entries for read-only reporting (traction page). */
export async function getRegistry(): Promise<RegistryEntry[]> {
  return loadRegistry();
}

export interface AccrualState {
  /** Accrual-aware YES price in [0, 1]; null when it cannot be computed. */
  yesPrice: number | null;
  /** Accrual-adjusted reserves, in whole mUSDC. */
  reserveYes: number | null;
  reserveNo: number | null;
  /** Effective liquidity L at `now`, in whole mUSDC. */
  lEff: number | null;
}

/**
 * Accrual-aware market state — identical math to the proven lifecycle run:
 * stored reserves are stale from lastAccrualTs, so rescale them by the
 * L_eff decay between the last accrual and now before pricing.
 * On-chain reserve/L values are Q64.64 fixed point over µUSDC, so the
 * i80f48 conversion yields µUSDC; divide by 1e6 for whole-token amounts.
 */
function accrualState(account: MarketAccount, now: number): AccrualState {
  try {
    const endTs = account.endTs.toNumber();
    const lastAccrualTs = account.lastAccrualTs.toNumber();
    const lZero = i80f48ToNumber(account.lZero);
    const lEffMicro = lZero * Math.sqrt(Math.max(endTs - now, 1));
    const lLast = lZero * Math.sqrt(Math.max(endTs - lastAccrualTs, 1));
    if (lLast <= 0 || lEffMicro <= 0) {
      return { yesPrice: null, reserveYes: null, reserveNo: null, lEff: null };
    }
    const xMicro = i80f48ToNumber(account.reserveYes) * (lEffMicro / lLast);
    const yMicro = i80f48ToNumber(account.reserveNo) * (lEffMicro / lLast);
    const price = priceFromReserves(xMicro, yMicro, lEffMicro);
    return {
      yesPrice: Number.isFinite(price)
        ? Math.min(1, Math.max(0, price))
        : null,
      reserveYes: xMicro / 1e6,
      reserveNo: yMicro / 1e6,
      lEff: lEffMicro / 1e6,
    };
  } catch {
    return { yesPrice: null, reserveYes: null, reserveNo: null, lEff: null };
  }
}

function accrualYesPrice(account: MarketAccount, now: number): number | null {
  return accrualState(account, now).yesPrice;
}

function toSummary(
  pda: PublicKey,
  account: MarketAccount,
  registryByPda: Map<string, RegistryEntry>,
  now: number,
): MarketSummary {
  const endTs = account.endTs.toNumber();
  const resolved = account.resolved || account.winningSide !== 0;
  const status: MarketStatus = resolved
    ? "resolved"
    : endTs <= now
      ? "ended"
      : "live";
  const registry = registryByPda.get(pda.toBase58()) ?? null;
  const onChainName = decodeName(account.name).trim();
  return {
    pda: pda.toBase58(),
    marketId: account.marketId.toString(),
    question: registry?.question || onChainName || `Market ${account.marketId.toString()}`,
    status,
    yesPrice: resolved ? (account.winningSide === 1 ? 1 : 0) : accrualYesPrice(account, now),
    endTs,
    startTs: account.startTs.toNumber(),
    resolved,
    winningSide: account.winningSide,
    authority: account.authority.toBase58(),
    registry,
  };
}

export async function listMarkets(): Promise<{
  markets: MarketSummary[];
  /** Markets on the board (collateral = this app's devnet mUSDC). */
  total: number;
  /** Live markets on the board. */
  live: number;
  /** All markets the program has, any collateral mint. */
  programTotal: number;
  /** Program markets hidden because their collateral is a different mint. */
  hiddenOtherCollateral: number;
}> {
  const client = readOnlyClient();
  const registry = await loadRegistry();
  const registryByPda = new Map(registry.map((e) => [e.marketPda, e]));
  const now = Math.floor(Date.now() / 1000);
  const all = await client.fetchAllMarkets(443);
  // Board filter (Day 4): the demo account holds only this app's devnet
  // mUSDC, so markets collateralised in any other mint cannot be traded
  // from the app at all (a swap fails at simulation with an empty ATA).
  // The decoded account already carries its collateral mint, so the
  // filter costs no extra RPC. Hidden markets stay reachable by direct
  // /market/<id> link; the board just doesn't list them, and the counts
  // below say how many are hidden.
  const tradeable = all.filter(
    ({ account }) => account.collateralMint.toBase58() === COLLATERAL_MINT,
  );
  const markets = tradeable.map(({ publicKey, account }) =>
    toSummary(publicKey, account, registryByPda, now),
  );
  // Live first (soonest expiry first), then ended, then resolved (newest end first).
  const rank = (s: MarketStatus) => (s === "live" ? 0 : s === "ended" ? 1 : 2);
  markets.sort((a, b) =>
    rank(a.status) !== rank(b.status)
      ? rank(a.status) - rank(b.status)
      : a.status === "live"
        ? a.endTs - b.endTs
        : b.endTs - a.endTs,
  );
  return {
    markets,
    total: markets.length,
    live: markets.filter((m) => m.status === "live").length,
    programTotal: all.length,
    hiddenOtherCollateral: all.length - tradeable.length,
  };
}

export async function getMarketById(
  marketId: string,
): Promise<MarketSummary | null> {
  let id: bigint;
  try {
    id = BigInt(marketId);
  } catch {
    return null;
  }
  const client = readOnlyClient();
  const pda = client.marketPda(id);
  const account = await client.fetchMarket(pda);
  if (!account) return null;
  const registry = await loadRegistry();
  const registryByPda = new Map(registry.map((e) => [e.marketPda, e]));
  const now = Math.floor(Date.now() / 1000);
  return toSummary(pda, account, registryByPda, now);
}

export interface MarketDetail extends MarketSummary {
  /** Accrual-adjusted YES reserve, whole mUSDC. */
  reserveYes: number | null;
  /** Accrual-adjusted NO reserve, whole mUSDC. */
  reserveNo: number | null;
  /** reserveYes + reserveNo, whole mUSDC. */
  totalReserves: number | null;
  /** Effective liquidity L at read time, whole mUSDC. */
  effectiveLiquidity: number | null;
  /** pm-AMM pool value V(P) = L_eff · φ(Φ⁻¹(P)), whole mUSDC. */
  poolValue: number | null;
  /** Total LP shares outstanding (Q64.64 converted). */
  totalLpShares: number | null;
  lastAccrualTs: number;
  /** Seed price in bps; 0 = legacy 50/50 open. */
  initialPriceBps: number;
  vault: string;
  yesMint: string;
  noMint: string;
  collateralMint: string;
}

export async function getMarketDetailById(
  marketId: string,
): Promise<MarketDetail | null> {
  let id: bigint;
  try {
    id = BigInt(marketId);
  } catch {
    return null;
  }
  const client = readOnlyClient();
  const pda = client.marketPda(id);
  const account = await client.fetchMarket(pda);
  if (!account) return null;
  const registry = await loadRegistry();
  const registryByPda = new Map(registry.map((e) => [e.marketPda, e]));
  const now = Math.floor(Date.now() / 1000);
  const summary = toSummary(pda, account, registryByPda, now);
  const state = accrualState(account, now);
  const totalReserves =
    state.reserveYes !== null && state.reserveNo !== null
      ? state.reserveYes + state.reserveNo
      : null;
  // poolValue needs an interior price; at P ∈ {0, 1} (resolved) it is
  // degenerate, so report null rather than a fabricated figure.
  let pool: number | null = null;
  if (
    summary.yesPrice !== null &&
    summary.yesPrice > 0 &&
    summary.yesPrice < 1 &&
    state.lEff !== null
  ) {
    try {
      const v = poolValue(summary.yesPrice, state.lEff * 1e6) / 1e6;
      pool = Number.isFinite(v) ? v : null;
    } catch {
      pool = null;
    }
  }
  let lpShares: number | null = null;
  try {
    // Shares are i80f48 fixed point over µUSDC (verified 2026-12-02: a
    // 50 mUSDC seed reads 50,000,000 here) — divide to whole units so
    // this matches the per-account LP position display.
    const s = i80f48ToNumber(account.totalLpShares) / 1e6;
    lpShares = Number.isFinite(s) ? s : null;
  } catch {
    lpShares = null;
  }
  return {
    ...summary,
    reserveYes: state.reserveYes,
    reserveNo: state.reserveNo,
    totalReserves,
    effectiveLiquidity: state.lEff,
    poolValue: pool,
    totalLpShares: lpShares,
    lastAccrualTs: account.lastAccrualTs.toNumber(),
    initialPriceBps: account.initialPriceBps,
    vault: account.vault.toBase58(),
    yesMint: account.yesMint.toBase58(),
    noMint: account.noMint.toBase58(),
    collateralMint: account.collateralMint.toBase58(),
  };
}
