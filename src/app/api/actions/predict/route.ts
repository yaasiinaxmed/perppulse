import { NextResponse, type NextRequest } from "next/server";
import { ACTIONS_HEADERS } from "@/lib/actions-spec";
import { buildPredictSwap, MIN_SWAP_USDC } from "@/lib/predict-swap";
import { getPrediction } from "@/lib/predictions-data";
import { parseKey } from "@/lib/shield-tx";

export const dynamic = "force-dynamic";

const fail = (message: string, status = 400) => NextResponse.json({ message }, { status, headers: ACTIONS_HEADERS });

/**
 * Solana Action: trade a PREDICT pm-AMM market.
 * GET  ?market=<Market PDA> → Blink card with Buy YES / Buy NO buttons.
 * POST ?market=…&side=YES|NO&amount=… { account } → real pm-AMM `swap` transaction for the signer.
 */
export async function GET(req: NextRequest) {
  const market = req.nextUrl.searchParams.get("market");
  try {
    parseKey(market, "market");
  } catch {
    return fail("Query must include a valid `market` (PREDICT Market account)");
  }
  const p = await getPrediction(`predict:${market}`);
  if (!p) return fail("Market not found or already settled", 404);
  if (!p.pool) return fail("This market has no liquidity yet", 404);
  const href = (side: string, amount: string) => `/api/actions/predict?market=${market}&side=${side}&amount=${amount}`;
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  return NextResponse.json(
    {
      type: "action",
      icon: `${req.nextUrl.origin}/icon.svg`,
      title: p.question,
      description:
        `PREDICT pm-AMM · YES ${pct(p.yesPrice)} / NO ${pct(1 - p.yesPrice)}` +
        (p.fairValue != null ? ` · PerpPulse model fair value YES ${pct(p.fairValue)}` : "") +
        `. Swaps execute on PREDICT's pm-AMM program on Solana mainnet (2% fee), with a 1% min-output guard. Routed via PerpPulse.`,
      label: "Trade",
      links: {
        actions: [
          { type: "transaction", label: "Buy YES · $5", href: href("YES", "5") },
          { type: "transaction", label: "Buy NO · $5", href: href("NO", "5") },
          {
            type: "transaction",
            label: "Trade",
            href: `/api/actions/predict?market=${market}&side={side}&amount={amount}`,
            parameters: [
              { name: "side", label: "Side", type: "select", required: true, options: [{ label: "YES", value: "YES" }, { label: "NO", value: "NO" }] },
              { name: "amount", label: `USDC (min ${MIN_SWAP_USDC})`, type: "number", required: true, min: MIN_SWAP_USDC },
            ],
          },
        ],
      },
    },
    { headers: ACTIONS_HEADERS },
  );
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { account?: string } | null;
  const sp = req.nextUrl.searchParams;
  try {
    parseKey(body?.account, "account");
  } catch {
    return fail("Body must include a valid `account` (wallet public key)");
  }
  try {
    const r = await buildPredictSwap({
      account: body!.account!,
      market: sp.get("market") ?? "",
      side: sp.get("side")?.toUpperCase() === "NO" ? "NO" : "YES",
      amountUsdc: Number(sp.get("amount")),
    });
    return NextResponse.json({ type: "transaction", transaction: r.transaction, message: r.message }, { headers: ACTIONS_HEADERS });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not build swap");
  }
}

export function OPTIONS() {
  return new NextResponse(null, { headers: ACTIONS_HEADERS });
}
