/** Pure prediction-market pricing: shared by the server scanner and the client hedge calculator. */
import { clamp, normCdf } from "./math";
import type { LivePrediction, Market, PredictionSignal, PredictionUnderlying, PredictionView } from "./types";

const MIN_T = 1 / (365 * 24); // one hour, in years

/**
 * Model probability of YES for a price market.
 *  terminal: lognormal P(S_T ≷ K) = N(±d₂)
 *  touch:    driftless reflection principle P(max/min crosses K) = 2·N(−|ln(K/S)| / σ√T)
 */
export function fairYes(u: PredictionUnderlying, spot: number, vol: number, daysLeft: number): number {
  const t = Math.max(daysLeft / 365, MIN_T);
  const sd = Math.max(vol, 0.01) * Math.sqrt(t);
  const lnSK = Math.log(spot / u.strike);
  let p: number;
  if (u.kind === "terminal") {
    const pAbove = normCdf((lnSK - (sd * sd) / 2) / sd);
    p = u.direction === "above" ? pAbove : 1 - pAbove;
  } else {
    const alreadyThrough = u.direction === "above" ? spot >= u.strike : spot <= u.strike;
    p = alreadyThrough ? 1 : 2 * normCdf(-Math.abs(lnSK) / sd);
  }
  return clamp(p, 0.005, 0.995);
}

/** dP(YES)/d ln S: change in YES probability per unit log move of the underlying. */
export function yesDeltaPerLog(u: PredictionUnderlying, spot: number, vol: number, daysLeft: number): number {
  const h = 0.002;
  return (fairYes(u, spot * Math.exp(h), vol, daysLeft) - fairYes(u, spot * Math.exp(-h), vol, daysLeft)) / (2 * h);
}

function signalFor(p: LivePrediction, edge: number | null): PredictionSignal {
  if (edge != null) {
    if (edge >= 0.04) return "YES UNDERPRICED";
    if (edge <= -0.04) return "YES OVERPRICED";
  }
  if (p.delta24h != null && Math.abs(p.delta24h) >= 0.08) return "MOMENTUM SPIKE";
  if (p.yesPrice >= 0.85 || p.yesPrice <= 0.15) return "CROWDED CONSENSUS";
  return edge == null ? "NO QUANT MODEL" : "FAIRLY PRICED";
}

export function evaluatePrediction(p: LivePrediction, markets: Market[], now = Date.now()): PredictionView {
  const daysLeft = Math.max(0, (Date.parse(p.resolves) - now) / 86_400_000);
  const m = p.underlying ? markets.find((x) => x.symbol === p.underlying!.symbol) : undefined;
  let fairValue: number | null = null;
  let modelNote = "No perp underlying: odds are shown as quoted, without a quant fair value.";
  // Relative markets resolve their strike against the live mark (creation reference price is not on-chain).
  const u =
    p.underlying?.movePct != null && m
      ? { ...p.underlying, strike: +(m.markPrice * (1 + p.underlying.movePct)).toPrecision(6) }
      : p.underlying;
  if (u && m && u.strike > 0) {
    fairValue = fairYes(u, m.markPrice, m.annualVol, daysLeft);
    modelNote =
      `${u.kind === "touch" ? "Barrier-touch" : "Lognormal close"} model: ${m.symbol} mark ${m.markPrice.toPrecision(5)} vs strike ${u.strike}` +
      (u.movePct != null
        ? ` (${u.movePct > 0 ? "+" : ""}${(u.movePct * 100).toFixed(1)}% from the live mark: approximate, because the market's reference price is not stored on-chain)`
        : "") +
      `, σ ${(m.annualVol * 100).toFixed(0)}% (${m.volSource === "realized-30d" ? "30d realized" : "assumption"}), ${daysLeft < 1 ? `${(daysLeft * 24).toFixed(1)}h` : `${daysLeft.toFixed(1)}d`} to expiry.`;
  } else if (p.underlying) {
    modelNote = `${p.underlying.symbol} perp feed unavailable, so no fair value right now.`;
  }
  const edge = fairValue == null ? null : fairValue - p.yesPrice;
  let bestSide: PredictionView["bestSide"] = null;
  let kellyQuarter: number | null = null;
  let payoffMultiple: number | null = null;
  if (edge != null && fairValue != null) {
    bestSide = edge >= 0 ? "YES" : "NO";
    const price = clamp(bestSide === "YES" ? p.yesPrice : 1 - p.yesPrice, 0.001, 0.999);
    const fairSide = bestSide === "YES" ? fairValue : 1 - fairValue;
    kellyQuarter = Math.max(0, (fairSide - price) / (1 - price)) / 4;
    payoffMultiple = 1 / price;
  }
  return { ...p, underlying: u, fairValue, edge, signal: signalFor(p, edge), daysLeft, modelNote, kellyQuarter, bestSide, payoffMultiple };
}
