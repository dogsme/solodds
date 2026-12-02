// Keeper-local copy of quickstart-run/polling-confirm.cjs — identical logic.
// It must live here so its require("@solana/web3.js") resolves to the
// keeper's OWN node_modules copy of the library: a preload loaded from
// quickstart-run/ patches that directory's module instance instead, and
// the keeper's Connection stays unpatched (proven by the first keeper
// attempt on 2026-12-02: ws EPROTO errors + a 30s confirm timeout).

// polling-confirm.cjs — preload patch (does NOT modify the official quickstart).
//
// Why: this VM's egress goes through an HTTP proxy (https_proxy env). Node's
// `ws` library does not honor env proxies, so @solana/web3.js websocket
// subscription confirmation fails with TLS EPROTO errors even though the
// transactions land. This patch replaces Connection#confirmTransaction with
// an HTTPS polling implementation over getSignatureStatuses, which works
// through the proxy. Handles both the legacy string-signature strategy and
// the {signature, blockhash, lastValidBlockHeight} object strategy.

const { Connection } = require("@solana/web3.js");

const RANK = { processed: 0, confirmed: 1, finalized: 2 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

Connection.prototype.confirmTransaction = async function (strategy, commitment = "confirmed") {
  const signature = typeof strategy === "string" ? strategy : strategy.signature;
  const lastValidBlockHeight =
    strategy && typeof strategy === "object" ? strategy.lastValidBlockHeight : null;
  const target = RANK[commitment] != null ? RANK[commitment] : 1;
  const deadline = Date.now() + 180_000;

  for (;;) {
    const { value } = await this.getSignatureStatuses([signature]);
    const st = value && value[0];
    if (st) {
      if (st.err) {
        const e = new Error(
          `Transaction ${signature} failed: ${JSON.stringify(st.err)}`,
        );
        e.signature = signature;
        throw e;
      }
      const rank = st.confirmationStatus ? RANK[st.confirmationStatus] : 0;
      if (rank >= target) {
        return { context: { slot: st.slot }, value: { err: null } };
      }
    }
    if (lastValidBlockHeight != null) {
      const height = await this.getBlockHeight("confirmed");
      if (height > lastValidBlockHeight) {
        const e = new Error(
          `Transaction was not confirmed before block height ${lastValidBlockHeight} exceeded.`,
        );
        e.signature = signature;
        throw e;
      }
    }
    if (Date.now() > deadline) {
      const e = new Error(
        `Transaction was not confirmed in 180.00 seconds (polling strategy). Signature ${signature}`,
      );
      e.signature = signature;
      throw e;
    }
    await sleep(2000);
  }
};

console.log("[polling-confirm] confirmTransaction patched to HTTPS polling");
