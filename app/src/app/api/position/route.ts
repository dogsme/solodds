import { NextRequest, NextResponse } from "next/server";
import {
  demoTradingAvailable,
  DEMO_TRADING_UNAVAILABLE_REASON,
  getPosition,
} from "@/lib/trader";

// Server-side only; reads the demo account's balances from chain.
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
    // Hosted copy without the demo key file: degrade gracefully — the
    // UI renders its read-only note from this payload.
    return NextResponse.json({
      ok: true,
      available: false,
      reason: DEMO_TRADING_UNAVAILABLE_REASON,
    });
  }
  try {
    const position = await getPosition(marketId);
    return NextResponse.json({ ok: true, position });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
