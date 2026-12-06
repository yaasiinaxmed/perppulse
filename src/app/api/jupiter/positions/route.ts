import { NextResponse, type NextRequest } from "next/server";
import { isSampleOwner } from "@/lib/jupiter-sample";
import { quoteRescue, walletPositions, type RescueMode } from "@/lib/shield-exec";

export const dynamic = "force-dynamic";

/**
 * GET /api/jupiter/positions?owner=<wallet>&buffer=0.15[&position=<pubkey>&mode=topup|deleverage&amount=<n>]
 * Open Jupiter Perps positions read on-chain (Alchemy), each with both rescues sized to restore `buffer`.
 * With position + amount, also returns the post-rescue numbers: Jupiter's quote for a top-up,
 * Jupiter's fees + PerpPulse's calibrated liquidation estimate for a deleverage.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const owner = sp.get("owner") ?? "";
  const buffer = Math.min(0.9, Math.max(0.01, Number(sp.get("buffer") ?? 0.15) || 0.15));
  try {
    const { positions, provider } = await walletPositions(owner, buffer);
    const target = sp.get("position");
    const amount = Number(sp.get("amount"));
    const mode: RescueMode = sp.get("mode") === "deleverage" ? "deleverage" : "topup";
    let quote = null;
    if (target && amount > 0) {
      const p = positions.find((x) => x.pubkey === target);
      if (p) quote = await quoteRescue(owner, p, mode, amount);
    }
    return NextResponse.json({ owner, buffer, positions, provider, quote, sample: isSampleOwner(owner), checkedAt: Date.now() });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lookup failed" }, { status: 400 });
  }
}
