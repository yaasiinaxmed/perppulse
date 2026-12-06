import { NextResponse, type NextRequest } from "next/server";
import { buildPredictSwap } from "@/lib/predict-swap";

export const dynamic = "force-dynamic";

/** POST { account, market, side: "YES"|"NO", amount (USDC), slippageBps? } → unsigned PREDICT pm-AMM swap transaction. */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as
    | { account?: string; market?: string; side?: string; amount?: number | string; slippageBps?: number }
    | null;
  if (!b?.account || !b.market) return NextResponse.json({ error: "account and market are required" }, { status: 400 });
  try {
    const { quote, ...rest } = await buildPredictSwap({
      account: b.account,
      market: b.market,
      side: b.side === "NO" ? "NO" : "YES",
      amountUsdc: Number(b.amount),
      slippageBps: b.slippageBps,
    });
    const { poolAfter, ...q } = quote;
    void poolAfter; // internal pool state, not part of the API response
    return NextResponse.json({ ...rest, quote: q });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not build swap" }, { status: 400 });
  }
}
