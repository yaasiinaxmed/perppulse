import { NextResponse, type NextRequest } from "next/server";
import { ACTIONS_HEADERS } from "@/lib/actions-spec";
import { fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import { isJupAsset } from "@/lib/jupiter-perps";
import { buildShield, DEFAULT_BUFFER, MIN_CUT_USD, MIN_TOPUP_USDC, rescueTarget, type PositionView, type RescueMode } from "@/lib/shield-exec";
import { shieldFromParams } from "@/lib/shield-plan";
import { parseKey } from "@/lib/shield-tx";
import { SYMBOLS, type MarketSymbol } from "@/lib/types";

export const dynamic = "force-dynamic";

const fail = (message: string, status = 400) => NextResponse.json({ message }, { status, headers: ACTIONS_HEADERS });

interface ActionButton {
  type: "transaction";
  label: string;
  href: string;
  parameters?: { name: string; label: string; type: "number"; required: boolean; min: number }[];
}

function buttons(base: URLSearchParams, buffer: number, executable: boolean): ActionButton[] {
  const href = (mode: RescueMode, amount: string) => {
    const q = new URLSearchParams(base);
    q.set("mode", mode);
    q.set("amount", amount);
    return `/api/actions/hedge?${q.toString().replace("%7Bamount%7D", "{amount}")}`;
  };
  if (!executable) return [{ type: "transaction", label: "Preview (memo only)", href: href("topup", "0") }];
  return [
    { type: "transaction", label: `Top Up ${fmtPct(buffer, 0)} Buffer`, href: href("topup", "auto") },
    { type: "transaction", label: "Deleverage to Safe Cap", href: href("deleverage", "auto") },
    {
      type: "transaction",
      label: "Top up custom USDC",
      href: href("topup", "{amount}"),
      parameters: [{ name: "amount", label: `USDC (min ${MIN_TOPUP_USDC})`, type: "number", required: true, min: MIN_TOPUP_USDC }],
    },
  ];
}

/** Live rescue math for one on-chain position, written for a Blink card. */
function liveDescription(p: PositionView): string {
  const head = `LIVE · Jupiter Perps ${p.asset} ${p.side.toUpperCase()} ${p.leverage.toFixed(1)}x · size ${fmtUsd(p.sizeUsd, { compact: true })}. Liquidation ${fmtPrice(p.liquidationPrice)} is ${p.distancePct != null ? fmtPct(p.distancePct, 2) : "n/a"} from mark ${fmtPrice(p.mark)}.`;
  const target = fmtPct(p.buffer, 1);
  if (p.suggestedTopUp === 0) return `${head} Already ≥ ${target} buffer: no rescue needed.`;
  const top = p.topUpAfter
    ? ` Option 1, Top Up: add ${fmtUsd(p.suggestedTopUp)} USDC → liq ${fmtPrice(p.topUpAfter.liquidationPriceAfter)} (${target} buffer), size unchanged.`
    : "";
  const cut =
    p.suggestedCutUsd == null
      ? " Option 2, Deleverage: equity too thin to reach the buffer by trimming alone."
      : p.deleverageAfter
        ? ` Option 2, Deleverage: cut ${fmtUsd(p.suggestedCutUsd)} of size → est. liq ${fmtPrice(p.deleverageAfter.liquidationPriceAfter)}, ${p.deleverageAfter.leverageAfter.toFixed(1)}x, $0 USDC needed.`
        : "";
  return `${head}${top}${cut} Signing creates a Jupiter request that keepers execute; the transaction is built for the signing wallet's own position.`;
}

/**
 * Solana Action: "Liquidation Shield" (spec v2.4).
 * GET  ?owner=<wallet>[&position=<pubkey>]&buffer=0.15 → live rescue math for that wallet's position.
 * GET  ?market=SOL&side=LONG&collateral=…&leverage=… → sizing from the Pre-Trade Calculator inputs.
 * POST ?mode=topup|deleverage&amount=auto|<n> { account } → unsigned v0 transaction with a fresh Alchemy blockhash:
 *        topup      → createIncreasePositionMarketRequest (sizeUsdDelta 0, USDC collateral in)
 *        deleverage → createDecreasePositionMarketRequest (collateralUsdDelta 0, size cut)
 *      Wallets without a matching position get a clearly labelled no-funds simulation preview.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const icon = `${req.nextUrl.origin}/icon.svg`;
  try {
    const owner = sp.get("owner");
    if (owner) {
      parseKey(owner, "owner");
      const buffer = Math.min(0.9, Math.max(0.01, Number(sp.get("buffer") ?? DEFAULT_BUFFER) || DEFAULT_BUFFER));
      const { position } = await rescueTarget(owner, buffer, { positionPubkey: sp.get("position") });
      if (position) {
        const base = new URLSearchParams({
          market: position.asset,
          side: position.side.toUpperCase(),
          position: position.pubkey,
          owner,
          buffer: String(+buffer.toFixed(4)),
        });
        const danger = position.distancePct != null && position.distancePct < buffer;
        return NextResponse.json(
          {
            type: "action",
            icon,
            title: `${danger ? "Emergency Rescue" : "Liquidation Shield"} · ${position.asset}-PERP ${position.side.toUpperCase()}`,
            description: liveDescription(position),
            label: "Rescue position",
            links: { actions: buttons(base, buffer, true) },
          },
          { headers: ACTIONS_HEADERS },
        );
      }
    }

    const { market, input, sim, plan, query } = await shieldFromParams(sp);
    const executable = isJupAsset(market.symbol);
    const status = plan.alreadySafe
      ? `At these inputs liquidation is ${fmtPct(sim.distanceAfterHoldPct, 1)} away, above the ${fmtPct(plan.targetBuffer, 0)} buffer.`
      : `At these inputs liquidation is only ${fmtPct(sim.distanceAfterHoldPct, 2)} away. Restoring a ${fmtPct(plan.targetBuffer, 0)} buffer takes ${fmtUsd(plan.topUpUsd)} of collateral, or cutting ${fmtUsd(plan.reduceNotionalUsd, { compact: true })} of size.`;
    const how = executable
      ? ` "Top Up" adds USDC collateral (size unchanged); "Deleverage" trims size and keeps the collateral. Both are sized from the signing wallet's live Jupiter Perps ${market.symbol} ${input.direction.toLowerCase()}. Wallets without that position get a no-funds simulation preview.`
      : ` ${market.symbol}-PERP is not listed on Jupiter Perps, so this Action only previews the plan via SPL Memo.`;
    return NextResponse.json(
      {
        type: "action",
        icon,
        title: `PerpPulse Liquidation Shield · ${market.perp} ${input.direction}`,
        description: status + how,
        label: executable ? "Rescue position" : "Preview",
        links: { actions: buttons(query, plan.targetBuffer, executable) },
      },
      { headers: ACTIONS_HEADERS },
    );
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not price this position");
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { account?: string } | null;
  try {
    parseKey(body?.account, "account");
  } catch {
    return fail("Body must include a valid `account` (wallet public key)");
  }
  const sp = req.nextUrl.searchParams;
  try {
    const mode: RescueMode = sp.get("mode") === "deleverage" ? "deleverage" : "topup";
    const rawAmount = sp.get("amount") ?? "auto";
    const amount = rawAmount === "auto" ? "auto" : Number(rawAmount);
    if (amount !== "auto" && (!Number.isFinite(amount) || amount < 0)) return fail("Invalid amount");
    const symbol = (sp.get("market") ?? "SOL").toUpperCase().replace("-PERP", "") as MarketSymbol;
    if (!SYMBOLS.includes(symbol)) return fail(`Unknown market ${symbol}`);
    const buffer = Math.min(0.9, Math.max(0.01, Number(sp.get("buffer") ?? DEFAULT_BUFFER) || DEFAULT_BUFFER));
    if (amount !== "auto" && amount > 0 && amount < (mode === "deleverage" ? MIN_CUT_USD : MIN_TOPUP_USDC)) {
      return fail(mode === "deleverage" ? `Minimum size cut is $${MIN_CUT_USD}` : `Minimum top-up is ${MIN_TOPUP_USDC} USDC`);
    }
    const result = await buildShield({
      account: body!.account!,
      market: symbol,
      side: (sp.get("side") ?? "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG",
      positionPubkey: sp.get("position"),
      mode,
      amount,
      buffer,
    });
    // Blink clients never get a no-op transaction to sign: wallets would rightly flag it. Only the PerpPulse UI
    // asks for the preview (preview=1), and it simulates it without ever prompting the wallet.
    if (result.mode === "preview" && sp.get("preview") !== "1") {
      return fail(
        `This wallet has no open Jupiter Perps ${symbol} ${sp.get("side")?.toUpperCase() === "SHORT" ? "short" : "long"}, so there is nothing to rescue. Connect the wallet that holds the position.`,
        422,
      );
    }
    return NextResponse.json(
      {
        type: "transaction",
        transaction: result.transaction,
        message: result.message,
        // Non-spec fields used by the PerpPulse UI.
        mode: result.mode,
        rescue: result.rescue,
        instructions: result.instructions,
        blockhash: result.blockhash,
        provider: result.provider,
        amountUsdc: result.amountUsdc,
        cutUsd: result.cutUsd,
        position: result.position,
        before: result.before,
        after: result.after,
      },
      { headers: ACTIONS_HEADERS },
    );
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not build transaction", 422);
  }
}

export function OPTIONS() {
  return new NextResponse(null, { headers: ACTIONS_HEADERS });
}
