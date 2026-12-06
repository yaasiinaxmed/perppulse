import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { perpBrief, predictionBrief, upgradeBrief } from "@/lib/brief";
import { getMarkets } from "@/lib/perps-data";
import { getPrediction } from "@/lib/predictions-data";
import { simulate } from "@/lib/risk";
import { SYMBOLS } from "@/lib/types";

export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("perp"),
    symbol: z.enum(SYMBOLS),
    position: z.object({
      direction: z.enum(["LONG", "SHORT"]),
      venue: z.enum(["jupiter", "phoenix"]).default("jupiter"),
      collateral: z.number().positive().max(1e9),
      leverage: z.number().min(1).max(250),
      entry: z.number().positive(),
      exit: z.number().positive(),
      holdHours: z.number().min(1).max(24 * 365),
    }),
  }),
  z.object({ kind: z.literal("prediction"), id: z.string() }),
]);

export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid brief request." }, { status: 400 });
  const { markets } = await getMarkets();
  const data = parsed.data;

  if (data.kind === "perp") {
    const { symbol, position } = data;
    const market = markets.find((m) => m.symbol === symbol);
    if (!market) return NextResponse.json({ error: `${symbol}-PERP feed unavailable` }, { status: 503 });
    const sim = simulate(position, market);
    const brief = perpBrief(market, position, sim);
    const marketFacts = { ...market, fundingHistory: undefined };
    return NextResponse.json(await upgradeBrief(brief, { market: marketFacts, position, sim }));
  }

  const view = await getPrediction(data.id);
  if (!view) return NextResponse.json({ error: "Market is resolved or no longer on-chain." }, { status: 404 });
  return NextResponse.json(await upgradeBrief(predictionBrief(view), view));
}
