/**
 * pm-AMM: the prediction-market AMM from Moallemi & Robinson (Paradigm, 2024),
 * "pm-AMM: A Uniform AMM for Prediction Markets".
 *
 * Pool holds x YES and y NO outcome tokens (each pays $1 or $0 at expiry T).
 * Static invariant, with u = (y − x) / L:
 *
 *     (y − x)·Φ(u) + L·φ(u) − y = 0           price of YES  P = Φ(u)
 *
 * Dynamic pm-AMM replaces L with L_eff = L·√(T − t). Liquidity shrinks as
 * resolution approaches, which keeps the LP's expected loss-versus-rebalancing
 * (LVR) a constant fraction of pool value per unit time instead of blowing up
 * in the final hours, when outcome-token prices jump toward 0 or 1.
 *
 * Useful closed forms (with g(u) = u·Φ(u) + φ(u)):
 *     y = L_eff·g(u)       x = L_eff·(g(u) − u)       pool value V = L_eff·φ(u)
 *
 * Trades are routed through complete sets: $A of USDC mints A YES + A NO.
 * Buying YES deposits the A NO into the pool and withdraws YES so the invariant
 * holds; buying NO is symmetric.
 */
import { clamp, normCdf } from "./math";
import type { OnchainPool } from "./types";

export type Outcome = "YES" | "NO";

const SQRT_2PI = Math.sqrt(2 * Math.PI);
export const normPdf = (u: number) => Math.exp(-(u * u) / 2) / SQRT_2PI;

/** Inverse standard normal CDF (Acklam's rational approximation, |rel err| < 1.2e-9). */
export function normInv(p: number): number {
  const q = clamp(p, 1e-12, 1 - 1e-12);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (q < lo) {
    const r = Math.sqrt(-2 * Math.log(q));
    return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  }
  if (q > 1 - lo) {
    const r = Math.sqrt(-2 * Math.log(1 - q));
    return -(((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  }
  const r = q - 0.5;
  const s = r * r;
  return ((((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r) / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
}

/** g(u) = y / L_eff; strictly increasing (g' = Φ(u)). */
const g = (u: number) => u * normCdf(u) + normPdf(u);
/** h(u) = x / L_eff; strictly decreasing (h' = Φ(u) − 1). */
const h = (u: number) => g(u) - u;

/** Bisection on a monotone function over u ∈ [−9, 9]. */
function solveU(fn: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -9;
  let hi = 9;
  for (let i = 0; i < 90; i++) {
    const mid = (lo + hi) / 2;
    const above = fn(mid) > target;
    if (above === increasing) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export interface Pool {
  /** YES reserves */
  x: number;
  /** NO reserves */
  y: number;
  /** Base liquidity parameter L */
  L: number;
  /** Time to expiry, days */
  tauDays: number;
  /** L·√τ — the liquidity actually quoting right now */
  Leff: number;
}

/** Static pm-AMM invariant residual; 0 on the curve. */
export function invariant(x: number, y: number, Leff: number): number {
  const u = (y - x) / Leff;
  return (y - x) * normCdf(u) + Leff * normPdf(u) - y;
}

/** Implied probability of YES from reserves: P = Φ((y − x) / L_eff). */
export function impliedProbability(x: number, y: number, Leff: number): number {
  return normCdf((y - x) / Leff);
}

export function poolValue(pool: Pool): number {
  return pool.Leff * normPdf((pool.y - pool.x) / pool.Leff);
}

/**
 * Builds the pool consistent with an observed YES price and pool value (USD),
 * with τ days left. L is backed out from V = L·√τ·φ(Φ⁻¹(P)).
 */
export function poolFromMarket(price: number, valueUsd: number, tauDays: number): Pool {
  // Guards keep every downstream quote finite: prices pinned at 0/1, zero depth or zero time.
  const p = clamp(Number.isFinite(price) ? price : 0.5, 0.005, 0.995);
  const tau = Math.max(Number.isFinite(tauDays) ? tauDays : 0, 1 / 24);
  const value = Math.max(Number.isFinite(valueUsd) ? valueUsd : 0, 100);
  const u = normInv(p);
  const Leff = value / normPdf(u);
  return { x: Leff * h(u), y: Leff * g(u), L: Leff / Math.sqrt(tau), tauDays: tau, Leff };
}

/**
 * Pool from a PREDICT pm-AMM Market account (already rescaled to now on the server):
 * L_eff = L₀·√(T − t) from chain, reserves in USDC.
 */
export function poolFromChain(p: OnchainPool, nowMs = Date.now()): Pool {
  const tau = Math.max((p.endTs * 1000 - nowMs) / 86_400_000, 1 / 24);
  return { x: p.reserveYes, y: p.reserveNo, L: p.lEff / Math.sqrt(tau), tauDays: tau, Leff: p.lEff };
}

/** The same pool after `days` pass with no trades: L_eff decays with √(T − t). */
export function decayPool(pool: Pool, days: number): Pool {
  const tau = Math.max(pool.tauDays - days, 1 / 24);
  const Leff = pool.L * Math.sqrt(tau);
  const u = (pool.y - pool.x) / pool.Leff; // price held constant
  return { x: Leff * h(u), y: Leff * g(u), L: pool.L, tauDays: tau, Leff };
}

export interface TradeQuote {
  side: Outcome;
  amountUsd: number;
  /** Swap fee taken from the USDC leg (PREDICT: 2%). */
  feeUsd: number;
  sharesOut: number;
  /** Probability-space price of the chosen side before the trade. */
  startPrice: number;
  /** Average price paid per share (USDC / share). */
  avgPrice: number;
  /** Marginal price of the chosen side after the trade. */
  endPrice: number;
  /** avgPrice / startPrice − 1 */
  slippagePct: number;
  /** endPrice − startPrice, in probability points (0–1). */
  priceImpact: number;
  /** YES probability after the trade. */
  yesAfter: number;
  poolAfter: Pool;
}

export function quoteTrade(pool: Pool, side: Outcome, amountUsd: number, feeBps = 0): TradeQuote {
  const gross = Math.max(0, Number.isFinite(amountUsd) ? amountUsd : 0);
  const feeUsd = (gross * clamp(feeBps, 0, 10_000)) / 10_000;
  // The fee is taken from the input; the rest trades on the curve.
  const A = gross - feeUsd;
  const yes0 = impliedProbability(pool.x, pool.y, pool.Leff);
  const startPrice = side === "YES" ? yes0 : 1 - yes0;
  let x2 = pool.x;
  let y2 = pool.y;
  let sharesOut: number;
  if (side === "YES") {
    y2 = pool.y + A;
    const u = solveU(g, y2 / pool.Leff, true);
    x2 = y2 - pool.Leff * u;
    sharesOut = A + (pool.x - x2);
  } else {
    x2 = pool.x + A;
    const u = solveU(h, x2 / pool.Leff, false);
    y2 = x2 + pool.Leff * u;
    sharesOut = A + (pool.y - y2);
  }
  const yesAfter = impliedProbability(x2, y2, pool.Leff);
  const endPrice = side === "YES" ? yesAfter : 1 - yesAfter;
  const avgPrice = gross > 0 && sharesOut > 1e-9 ? clamp(gross / sharesOut, 0, 1) : startPrice;
  return {
    side,
    amountUsd: gross,
    feeUsd,
    sharesOut,
    startPrice,
    avgPrice,
    endPrice,
    slippagePct: startPrice > 0 ? avgPrice / startPrice - 1 : 0,
    priceImpact: endPrice - startPrice,
    yesAfter,
    poolAfter: { ...pool, x: x2, y: y2 },
  };
}

export interface EdgeAfterSlippage {
  /** Model probability of the chosen side. */
  fairSide: number;
  /** fairSide − avgPrice, probability points. */
  netEdge: number;
  /** Expected profit in USDC: shares × fair − amount. */
  evUsd: number;
  /** evUsd / amount. */
  evPct: number;
}

export function edgeAfterSlippage(quote: TradeQuote, fairYes: number): EdgeAfterSlippage {
  const fairSide = quote.side === "YES" ? fairYes : 1 - fairYes;
  const evUsd = quote.sharesOut * fairSide - quote.amountUsd;
  return {
    fairSide,
    netEdge: fairSide - quote.avgPrice,
    evUsd,
    evPct: quote.amountUsd > 0 ? evUsd / quote.amountUsd : 0,
  };
}

/**
 * Size at which the pool's marginal price reaches model fair value: the
 * EV-maximizing trade. Past it, every extra dollar has negative edge.
 * Closed form: move u to Φ⁻¹(fair) and read the deposit off g or h.
 */
export function maxSizeBeforeEdgeVanishes(pool: Pool, side: Outcome, fairYes: number, feeBps = 0): number {
  const yes0 = impliedProbability(pool.x, pool.y, pool.Leff);
  const fee = clamp(feeBps, 0, 9_999) / 10_000;
  // With a fee the marginal price paid is P/(1−fee), so edge vanishes where P = fair·(1−fee).
  const fairSide = (side === "YES" ? fairYes : 1 - fairYes) * (1 - fee);
  const target = side === "YES" ? fairSide : 1 - fairSide;
  if (side === "YES" ? target <= yes0 : target >= yes0) return 0;
  const u = normInv(clamp(target, 0.001, 0.999));
  const net = side === "YES" ? Math.max(0, pool.Leff * g(u) - pool.y) : Math.max(0, pool.Leff * h(u) - pool.x);
  return net / (1 - fee);
}

/** Size at which average-price edge hits zero (total EV = 0). */
export function breakEvenSize(pool: Pool, side: Outcome, fairYes: number, feeBps = 0): number {
  const optimal = maxSizeBeforeEdgeVanishes(pool, side, fairYes, feeBps);
  if (optimal <= 0) return 0;
  let lo = optimal;
  let hi = optimal * 2;
  while (edgeAfterSlippage(quoteTrade(pool, side, hi, feeBps), fairYes).evUsd > 0 && hi < 1e10) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (edgeAfterSlippage(quoteTrade(pool, side, mid, feeBps), fairYes).evUsd > 0) lo = mid;
    else hi = mid;
  }
  return lo;
}

export type LvrLevel = "LOW" | "MODERATE" | "HIGH" | "SEVERE";

export interface LvrRisk {
  /** Expected LVR as a share of pool value per day: 1 / (2τ). */
  dailyLvrPct: number;
  /** Expected LVR in USD per day at current pool value. */
  dailyLvrUsd: number;
  /** Share of current liquidity still quoting in 7 days (√ decay). */
  depthIn7d: number;
  /** Expected share of pool value lost to LVR if held to expiry from now, static-L comparison. */
  staticLvrMultiple: number;
  score: number;
  level: LvrLevel;
}

/**
 * LP decay / LVR risk. Under the dynamic pm-AMM the expected LVR rate is
 * V_t / (2(T − t)): uniform relative to pool value, but it rises as τ shrinks.
 * The score maps daily LVR onto 0–100, saturating at 5%/day (τ = 10 days).
 */
export function lvrRisk(pool: Pool): LvrRisk {
  const tau = pool.tauDays;
  const daily = 1 / (2 * tau);
  const value = poolValue(pool);
  const score = Math.round(clamp((daily / 0.05) * 100, 0, 100));
  return {
    dailyLvrPct: daily,
    dailyLvrUsd: value * daily,
    depthIn7d: tau > 7 ? Math.sqrt((tau - 7) / tau) : 0,
    // A static pm-AMM keeps full L to expiry; its LVR in the final day alone
    // is roughly √τ times the dynamic pool's.
    staticLvrMultiple: Math.sqrt(tau),
    score,
    level: score < 25 ? "LOW" : score < 50 ? "MODERATE" : score < 75 ? "HIGH" : "SEVERE",
  };
}
