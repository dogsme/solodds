import { NextRequest, NextResponse } from "next/server";
import {
  demoTradingAvailable,
  DEMO_TRADING_UNAVAILABLE_REASON,
  depositLiquidityToMarket,
  getLpPosition,
  MAX_LP_DEPOSIT_MUSDC,
} from "@/lib/trader";
import { solscanTxUrl } from "@/lib/config";

// Server-side only: LP position reads and LP deposits for the demo
// account on devnet. The demo key never leaves the server (lib/trader.ts).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const marketId = req.nextUrl.searchParams.get("marketId");
  if (!marketId) {
    return NextResponse.json(
      { ok: false, error: "marketId query parameter is required" },
      { status: 400 },
    );
  }
  if (!(await demoTradingAvailable())) {
    // Same graceful payload as /api/position — the LP panel renders
    // its read-only note from this.
    return NextResponse.json({
      ok: true,
      available: false,
      reason: DEMO_TRADING_UNAVAILABLE_REASON,
    });
  }
  try {
    const lp = await getLpPosition(marketId);
    return NextResponse.json({ ok: true, lp });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  let body: { marketId?: string; amountMusdc?: number };
  try {
    body = (await req.json()) as { marketId?: string; amountMusdc?: number };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be JSON { marketId, amountMusdc }" },
      { status: 400 },
    );
  }
  const { marketId, amountMusdc } = body;
  if (
    !marketId ||
    typeof amountMusdc !== "number" ||
    !Number.isFinite(amountMusdc) ||
    amountMusdc <= 0 ||
    amountMusdc > MAX_LP_DEPOSIT_MUSDC
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: `marketId and amountMusdc (0 < amount ≤ ${MAX_LP_DEPOSIT_MUSDC}) are required`,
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
    const result = await depositLiquidityToMarket(marketId, amountMusdc);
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
