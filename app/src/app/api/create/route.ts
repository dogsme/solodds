import { NextRequest, NextResponse } from "next/server";
import {
  createUserMarket,
  demoTradingAvailable,
  DEMO_TRADING_UNAVAILABLE_REASON,
  MAX_DURATION_SECS,
  MAX_SEED_MUSDC,
  MIN_DURATION_SECS,
} from "@/lib/trader";
import { solscanTxUrl } from "@/lib/config";

// Server-side only: creates + seeds a market with the demo account and
// publishes its registry entry (see lib/trader.ts createUserMarket). The
// demo key never leaves the server; the response carries signatures and
// public market data only.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CreateBody {
  question?: unknown;
  strikeUsd?: unknown;
  durationSecs?: unknown;
  seedMusdc?: unknown;
}

export async function POST(req: NextRequest) {
  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: "Request body must be JSON { question, strikeUsd, durationSecs, seedMusdc }",
      },
      { status: 400 },
    );
  }
  const { question, strikeUsd, durationSecs, seedMusdc } = body;
  if (
    typeof question !== "string" ||
    typeof strikeUsd !== "number" ||
    typeof durationSecs !== "number" ||
    typeof seedMusdc !== "number"
  ) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "question (string), strikeUsd (number), durationSecs (number) and seedMusdc (number) are required",
      },
      { status: 400 },
    );
  }
  if (durationSecs < MIN_DURATION_SECS || durationSecs > MAX_DURATION_SECS) {
    return NextResponse.json(
      {
        ok: false,
        error: `durationSecs must be between ${MIN_DURATION_SECS} (program minimum) and ${MAX_DURATION_SECS}`,
      },
      { status: 400 },
    );
  }
  if (seedMusdc <= 0 || seedMusdc > MAX_SEED_MUSDC) {
    return NextResponse.json(
      { ok: false, error: `seedMusdc must be between 0 and ${MAX_SEED_MUSDC}` },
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
    const result = await createUserMarket({
      question,
      strikeUsd,
      durationSecs,
      seedMusdc,
    });
    return NextResponse.json({
      ok: true,
      marketId: result.marketId,
      marketPda: result.marketPda,
      endTs: result.endTs,
      marketUrl: `/market/${result.marketId}`,
      signatures: result.signatures,
      solscan: result.signatures.map(solscanTxUrl),
      detail: result.detail,
      registryEntry: result.registryEntry,
      position: result.position,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
