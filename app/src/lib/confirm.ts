// Polling transaction confirmation for server-side sends.
//
// Why: this VM's egress goes through an HTTP proxy that Node's `ws`
// library does not honor, so @solana/web3.js websocket-subscription
// confirmation fails with TLS EPROTO errors even though transactions
// land. This is the exact logic proven on devnet 2026-11-30 in
// quickstart-run/polling-confirm.cjs (which patched the Connection
// prototype via a Node preload), adapted here as an imported helper
// that patches ONE Connection instance: confirmTransaction is replaced
// with an HTTPS polling loop over getSignatureStatuses, which works
// through the proxy. Handles both the legacy string-signature strategy
// and the { signature, blockhash, lastValidBlockHeight } strategy.

import { Connection } from "@solana/web3.js";

const RANK: Record<string, number> = { processed: 0, confirmed: 1, finalized: 2 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function applyPollingConfirm(connection: Connection): Connection {
  const patched = connection as Connection & {
    confirmTransaction: Connection["confirmTransaction"];
  };
  patched.confirmTransaction = (async (
    strategy: unknown,
    commitment: string = "confirmed",
  ) => {
    const signature =
      typeof strategy === "string"
        ? strategy
        : (strategy as { signature: string }).signature;
    const lastValidBlockHeight =
      strategy && typeof strategy === "object"
        ? ((strategy as { lastValidBlockHeight?: number }).lastValidBlockHeight ??
          null)
        : null;
    const target = RANK[commitment] ?? 1;
    const deadline = Date.now() + 180_000;

    for (;;) {
      const { value } = await connection.getSignatureStatuses([signature]);
      const st = value && value[0];
      if (st) {
        if (st.err) {
          const e = new Error(
            `Transaction ${signature} failed: ${JSON.stringify(st.err)}`,
          ) as Error & { signature?: string };
          e.signature = signature;
          throw e;
        }
        const rank = st.confirmationStatus ? (RANK[st.confirmationStatus] ?? 0) : 0;
        if (rank >= target) {
          return { context: { slot: st.slot }, value: { err: null } };
        }
      }
      if (lastValidBlockHeight != null) {
        const height = await connection.getBlockHeight("confirmed");
        if (height > lastValidBlockHeight) {
          const e = new Error(
            `Transaction was not confirmed before block height ${lastValidBlockHeight} exceeded.`,
          ) as Error & { signature?: string };
          e.signature = signature;
          throw e;
        }
      }
      if (Date.now() > deadline) {
        const e = new Error(
          `Transaction was not confirmed in 180.00 seconds (polling strategy). Signature ${signature}`,
        ) as Error & { signature?: string };
        e.signature = signature;
        throw e;
      }
      await sleep(2000);
    }
  }) as Connection["confirmTransaction"];
  return connection;
}
