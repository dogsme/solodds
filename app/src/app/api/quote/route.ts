import { NextRequest, NextResponse } from "next/server";
import { getBuyQuote } from "@/lib/trader";

// Server-side only; accrual-aware buy quote for the fixed demo size.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const marketId = req.nextUrl.searchParams.get("marketId");
  const side = req.nextUrl.searchParams.get("side");
  if (!marketId || (side !== "yes" && side !== "no")) {
    return NextResponse.json(
      { ok: false, error: "marketId and side=yes|no query parameters are required" },
      { status: 400 },
    );
  }
  try {
    const quote = await getBuyQuote(marketId, side);
    return NextResponse.json({ ok: true, quote });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
