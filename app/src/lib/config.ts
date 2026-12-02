// Single source of truth for app-wide constants.
// Rename the product by changing APP_NAME here only — never hardcode the
// name in components or pages.

export const APP_NAME = "SolOdds";
export const APP_TAGLINE = "One-tap prediction markets on Solana";

// Predict pm-AMM program — same program id on devnet and mainnet.
export const PM_AMM_PROGRAM_ID = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

// Devnet mock-USDC collateral mint for the hackathon build.
export const COLLATERAL_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";

// Read-only RPC. Server-side only; override with SOLANA_RPC_URL.
export const RPC_URL =
  process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";

export const CLUSTER = "devnet";

export function solscanAccountUrl(address: string): string {
  return `https://solscan.io/account/${address}?cluster=${CLUSTER}`;
}

export function solscanTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}?cluster=${CLUSTER}`;
}
