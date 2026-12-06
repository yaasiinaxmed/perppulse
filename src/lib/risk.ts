import { fmtHours, fmtPct, fmtPrice } from "./format";
import { clamp, normCdf } from "./math";
import type { Market, PositionInput, SimResult } from "./types";
import { VENUES, carryFor, feeOf, mmrOf, resolveVenue } from "./venues";
/** Minimum liquidation buffer PerpPulse treats as "safe". */
export const SAFE_BUFFER = 0.15;

/** Isolated-margin liquidation price: equity = maintenance margin. */
export function liquidationPrice(dir: 1 | -1, entry: number, collateral: number, size: number, mmr: number): number {
  if (size <= 0) return NaN;
  const perUnit = collateral / size;
  return dir === 1 ? Math.max(0, (entry - perUnit) / (1 - mmr)) : (entry + perUnit) / (1 + mmr);
}

/** Highest leverage that keeps the liquidation price at least `buffer` away from entry. */
export function maxLeverageForBuffer(dir: 1 | -1, buffer: number, mmr: number): number {
  const inv = dir === 1 ? 1 - (1 - buffer) * (1 - mmr) : (1 + buffer) * (1 + mmr) - 1;
  if (inv <= 0) return 100;
  return Math.max(1, Math.floor((1 / inv) * 2) / 2);
}

export function simulate(p: PositionInput, m: Market): SimResult {
  const dir: 1 | -1 = p.direction === "LONG" ? 1 : -1;
  const collateral = Math.max(0, p.collateral);
  const leverage = clamp(p.leverage, 1, 250);
  const entry = p.entry > 0 ? p.entry : m.markPrice;
  const exit = p.exit > 0 ? p.exit : entry;
  const holdHours = Math.max(1, p.holdHours);
  // Venue parameters (max leverage, maintenance, fees, carry) come from the venue abstraction.
  const q = resolveVenue(m, p.venue);
  const venue = q?.venue ?? p.venue;
  const cfg = VENUES[venue];
  const mmr = q ? mmrOf(q) : cfg.defaults.maintenanceMarginBps / 10_000;
  const venueMax = q?.maxLeverage ?? cfg.defaults.maxLeverage;

  const notional = collateral * leverage;
  const size = notional / entry;
  const liqPrice = liquidationPrice(dir, entry, collateral, size, mmr);
  const distancePct = Math.abs(liqPrice - entry) / entry;

  // Carry: pool venues charge an hourly borrow fee on every position (always a cost);
  // orderbook funding is directional (longs pay when the rate is positive). With no live
  // venue quote, carry is excluded and flagged (carryAvailable = false) rather than assumed.
  const carryKind = cfg.carryKind;
  const carryAvailable = q != null && q.params !== "config";
  const carryHourly = q ? carryFor(q, p.direction) : 0;
  const feeRate = q ? feeOf(q) : cfg.defaults.takerFeeBps / 10_000;
  // Positive = this position pays.
  const fundingCost = carryHourly * notional * holdHours;
  const fees = 2 * feeRate * notional;
  const collateralAfterHold = Math.max(0, collateral - Math.max(0, fundingCost));
  const liqPriceAfterHold = liquidationPrice(dir, entry, collateralAfterHold, size, mmr);
  const distanceAfterHoldPct = Math.abs(liqPriceAfterHold - entry) / entry;

  const targetBeyondLiq = dir === 1 ? exit <= liqPrice : exit >= liqPrice;
  const grossPnl = targetBeyondLiq ? -collateral : dir * (exit - entry) * size;
  const netPnl = targetBeyondLiq ? -collateral : grossPnl - fundingCost - fees;
  const roe = collateral > 0 ? netPnl / collateral : 0;

  const fundingShareOfProfit = grossPnl > 0 && fundingCost > 0 ? fundingCost / grossPnl : null;
  const hourlyFundingCost = carryHourly * notional;
  const fundingBreakevenHours = grossPnl > 0 && hourlyFundingCost > 0 ? (grossPnl - fees) / hourlyFundingCost : null;

  // Driftless GBM barrier-touch probability (reflection principle) over the hold window.
  const sigmaT = m.annualVol * Math.sqrt(holdHours / (24 * 365));
  const logDist = Math.abs(Math.log(liqPriceAfterHold > 0 ? liqPriceAfterHold / entry : 1e-9));
  const liqTouchProb = clamp(2 * normCdf(-logDist / sigmaT), 0, 1);

  const recommendedMaxLeverage = Math.min(maxLeverageForBuffer(dir, SAFE_BUFFER, mmr), venueMax);
  const volBuffer = Math.max(SAFE_BUFFER, 2.5 * sigmaT);
  const volAdjustedMaxLeverage = Math.min(maxLeverageForBuffer(dir, Math.min(volBuffer, 0.9), mmr), venueMax);
  const exceedsVenueMax = leverage > venueMax;

  const tight = distanceAfterHoldPct < SAFE_BUFFER || liqTouchProb > 0.25 || targetBeyondLiq;
  const fundingTrap =
    fundingCost > 0 &&
    ((fundingShareOfProfit != null && fundingShareOfProfit >= 0.35) ||
      (grossPnl > 0 && netPnl <= 0) ||
      fundingCost / Math.max(collateral, 1) >= 0.1);

  const verdict = tight ? "TIGHT_MARGIN" : fundingTrap ? "FUNDING_DRAG_TRAP" : "SAFE_BUFFER";
  const verdictLabel =
    verdict === "TIGHT_MARGIN"
      ? "TIGHT MARGIN — HIGH LIQUIDATION RISK"
      : verdict === "FUNDING_DRAG_TRAP"
        ? "FUNDING DRAG TRAP"
        : "SAFE BUFFER";

  const guidance: string[] = [];
  const side = p.direction.toLowerCase();
  if (targetBeyondLiq) {
    guidance.push(`Your target ${fmtPrice(exit)} sits beyond liquidation at ${fmtPrice(liqPrice)}: the position is wiped before it gets there.`);
  }
  if (tight) {
    guidance.push(
      `A ${fmtPct(distanceAfterHoldPct, 2)} move against you liquidates the ${side}. Cut leverage to ≤ ${recommendedMaxLeverage}x to keep a ${fmtPct(SAFE_BUFFER, 0)} buffer.`,
    );
    guidance.push(
      `${m.symbol} can move ±${fmtPct(sigmaT, 1)} (1σ) over ${fmtHours(holdHours)}; liquidation touch probability ≈ ${fmtPct(liqTouchProb, 0)}. Vol-adjusted max: ${volAdjustedMaxLeverage}x.`,
    );
  }
  const carryName = carryKind === "borrow" ? `${cfg.name} borrow fee` : `${cfg.name} funding`;
  if (fundingCost > 0) {
    const share = fundingShareOfProfit != null ? `${fmtPct(fundingShareOfProfit, 0)} of target profit` : `${fmtPct(fundingCost / Math.max(collateral, 1), 1)} of collateral`;
    guidance.push(
      `${carryName} drag costs ${share} over the hold.` +
        (fundingBreakevenHours != null ? ` Profit is fully eaten after ${fmtHours(fundingBreakevenHours)}; plan the exit before then.` : ""),
    );
  } else if (fundingCost < 0) {
    guidance.push(`This ${side} receives funding at the current rate, a tailwind of ${fmtPct(-fundingCost / Math.max(collateral, 1), 2)} on collateral over the hold.`);
  }
  if (exceedsVenueMax) {
    guidance.push(`${leverage}x exceeds the ${venueMax}x cap on ${cfg.name} ${m.perp}; the order would be rejected or resized.`);
  }
  if (!tight && !fundingTrap) {
    guidance.push(`Buffer holds: liquidation is ${fmtPct(distanceAfterHoldPct, 1)} away, about ${(logDist / sigmaT).toFixed(1)}σ over the hold.`);
  }

  if (!carryAvailable) guidance.push(`${cfg.name} carry feed unavailable: carry cost is excluded from these numbers until it reconnects.`);

  return {
    venue,
    carryKind,
    maxLeverage: venueMax,
    carryAvailable,
    carryHourly,
    feeRate,
    notional,
    size,
    mmr,
    liqPrice,
    liqPriceAfterHold,
    distancePct,
    distanceAfterHoldPct,
    grossPnl,
    fundingCost,
    fees,
    netPnl,
    roe,
    fundingShareOfProfit,
    fundingBreakevenHours,
    holdSigmaPct: sigmaT,
    liqTouchProb,
    recommendedMaxLeverage,
    volAdjustedMaxLeverage,
    exceedsVenueMax,
    targetBeyondLiq,
    marginHealth: clamp(distanceAfterHoldPct / 0.3, 0, 1),
    verdict,
    verdictLabel,
    guidance,
  };
}

export interface DeRiskPlan {
  targetBuffer: number;
  alreadySafe: boolean;
  /** Collateral needed for the liquidation price to sit `targetBuffer` from entry after carry. */
  requiredCollateral: number;
  topUpUsd: number;
  /** Largest notional the current collateral supports at the target buffer. */
  maxNotional: number;
  reduceNotionalUsd: number;
  /** Fraction of the position to close (0–1). */
  reduceFraction: number;
  leverageAfterTopUp: number;
  leverageAfterReduce: number;
}

/**
 * Exact de-risking math for isolated margin. Liquidation distance d from entry requires
 * collateral net of carry ≥ notional·k, with k = 1 − (1−d)(1−mmr) for longs and
 * (1+d)(1+mmr) − 1 for shorts. Carry paid over the hold (if positive) drains collateral.
 */
export function deRiskPlan(p: PositionInput, m: Market, sim: SimResult, targetBuffer = SAFE_BUFFER): DeRiskPlan {
  const dir = p.direction === "LONG" ? 1 : -1;
  const d = clamp(targetBuffer, 0.01, 0.95);
  const k = dir === 1 ? 1 - (1 - d) * (1 - sim.mmr) : (1 + d) * (1 + sim.mmr) - 1;
  const carryPerNotional = Math.max(0, sim.carryHourly) * Math.max(1, p.holdHours);
  const perNotional = k + carryPerNotional;
  const requiredCollateral = sim.notional * perNotional;
  const topUpUsd = Math.max(0, requiredCollateral - p.collateral);
  const maxNotional = perNotional > 0 ? p.collateral / perNotional : sim.notional;
  const reduceNotionalUsd = Math.max(0, sim.notional - maxNotional);
  return {
    targetBuffer: d,
    alreadySafe: sim.distanceAfterHoldPct >= d - 1e-9,
    requiredCollateral,
    topUpUsd,
    maxNotional,
    reduceNotionalUsd,
    reduceFraction: sim.notional > 0 ? reduceNotionalUsd / sim.notional : 0,
    leverageAfterTopUp: requiredCollateral > 0 ? sim.notional / Math.max(requiredCollateral, p.collateral) : 0,
    leverageAfterReduce: p.collateral > 0 ? Math.min(sim.notional, maxNotional) / p.collateral : 0,
  };
}

/** Target buffer that also covers a 2.5σ adverse move over the hold. */
export function volAdjustedBuffer(sim: SimResult): number {
  return Math.min(0.9, Math.max(SAFE_BUFFER, 2.5 * sim.holdSigmaPct));
}
