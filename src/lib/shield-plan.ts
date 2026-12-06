import "server-only";
import { getMarkets } from "./perps-data";
import { deRiskPlan, simulate, volAdjustedBuffer, type DeRiskPlan } from "./risk";
import { SYMBOLS, type Market, type MarketSymbol, type PositionInput, type SimResult } from "./types";

export interface ShieldContext {
  market: Market;
  input: PositionInput;
  sim: SimResult;
  plan: DeRiskPlan;
  /** Query string (without amount) that reproduces this position. */
  query: URLSearchParams;
}

const num = (v: string | null, fallback: number) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) ? n : fallback;
};

/**
 * Reads a position from URL params (market, side, collateral, leverage, entry, exit,
 * hold [hours], venue, buffer [0–1 or "vol"]) and prices it against live data. Used for the
 * Blink's description and suggested amounts; the transaction itself is sized from the
 * wallet's real on-chain position.
 */
export async function shieldFromParams(sp: URLSearchParams): Promise<ShieldContext> {
  const symbol = (sp.get("market") ?? "SOL").toUpperCase().replace("-PERP", "") as MarketSymbol;
  if (!SYMBOLS.includes(symbol)) throw new Error(`Unknown market ${symbol}`);
  const { markets } = await getMarkets();
  const market = markets.find((m) => m.symbol === symbol);
  if (!market) throw new Error(`${symbol}-PERP live feed is unavailable right now`);
  const direction = (sp.get("side") ?? "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG";
  const entry = num(sp.get("entry"), market.markPrice);
  const input: PositionInput = {
    direction,
    venue: sp.get("venue") === "phoenix" ? "phoenix" : "jupiter",
    collateral: Math.max(1, num(sp.get("collateral"), 1000)),
    leverage: Math.min(250, Math.max(1, num(sp.get("leverage"), 5))),
    entry,
    exit: num(sp.get("exit"), entry),
    holdHours: Math.max(1, num(sp.get("hold"), 72)),
  };
  const sim = simulate(input, market);
  const bufferParam = sp.get("buffer");
  const buffer = bufferParam === "vol" ? volAdjustedBuffer(sim) : Math.min(0.9, Math.max(0.01, num(bufferParam, 0.15)));
  const plan = deRiskPlan(input, market, sim, buffer);
  const query = new URLSearchParams({
    market: symbol,
    side: direction,
    collateral: String(input.collateral),
    leverage: String(input.leverage),
    entry: String(input.entry),
    exit: String(input.exit),
    hold: String(input.holdHours),
    venue: input.venue,
    buffer: String(+buffer.toFixed(4)),
  });
  return { market, input, sim, plan, query };
}
