import { NextRequest, NextResponse } from "next/server";
import {
  demoTradingAvailable,
  DEMO_TRADING_UNAVAILABLE_REASON,
  executeTrade,
  type TradeAction,
} from "@/lib/trader";
import { solscanTxUrl } from "@/lib/config";

// Server-side only: executes one demo-account action on devnet and
// returns the transaction signature(s). The demo key never leaves the
// server (see lib/trader.ts).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS: TradeAction[] = [
  "buyYes",
  "buyNo",
  "sellYes",
  "sellNo",
  "redeemPair",
  "claimWinnings",
  "claimLp",
];

export async function POST(req: NextRequest) {
  let body: { marketId?: string; action?: string };
  try {
    body = (await req.json()) as { marketId?: string; action?: string };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be JSON { marketId, action }" },
      { status: 400 },
    );
  }
  const { marketId, action } = body;
  if (!marketId || !action || !ACTIONS.includes(action as TradeAction)) {
    return NextResponse.json(
      {
        ok: false,
        error: `marketId and a valid action (${ACTIONS.join(", ")}) are required`,
      },
      { status: 400 },
    );
  }
  if (!(await demoTradingAvailable())) {
    return NextResponse.json(
      { ok: false, error: DEMO_TRADING_UNAVAILABLE_REASON },
      { status: 503 },
    );
  }
  try {
    const result = await executeTrade(marketId, action as TradeAction);
    return NextResponse.json({
      ok: true,
      signatures: result.signatures,
      solscan: result.signatures.map(solscanTxUrl),
      detail: result.detail,
      position: result.position,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
