"use client";

import { ArrowRight, GitCompareArrows } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import { poolFromChain, poolFromMarket, quoteTrade, type Outcome } from "@/lib/pm-amm";
import { fairYes, yesDeltaPerLog } from "@/lib/predictions-model";
import type { PredictionView } from "@/lib/types";
import { useTerminal } from "./terminal-context";

/**
 * Delta-hedges a prediction bet with the opposing perp. The bet's dollar delta per unit
 * log-move of the underlying is shares × dP/d ln S (numerical, same model as the scanner);
 * a perp of notional N has delta ±N, so the hedge is |delta| notional on the opposite side.
 */
export function CrossMarketHedge({ v, side, amount }: { v: PredictionView; side: Outcome; amount: number }) {
  const { data } = useTerminal();
  const [leverage, setLeverage] = useState(3);
  const u = v.underlying;
  const m = u ? data?.markets.find((x) => x.symbol === u.symbol) : undefined;

  const calc = useMemo(() => {
    if (!u || !m) return null;
    const pool = v.pool ? poolFromChain(v.pool) : poolFromMarket(v.yesPrice, 10_000, v.daysLeft);
    const shares = quoteTrade(pool, side, amount, v.pool?.feeBps ?? 200).sharesOut;
    const dYes = yesDeltaPerLog(u, m.markPrice, m.annualVol, v.daysLeft);
    const betDelta = shares * (side === "YES" ? dYes : -dYes);
    const notional = Math.abs(betDelta);
    const hedgeSide = betDelta > 0 ? "SHORT" : "LONG";
    const sd = m.annualVol * Math.sqrt(Math.max(v.daysLeft, 1 / 24) / 365);
    const sign = hedgeSide === "SHORT" ? -1 : 1;
    const target = m.markPrice * Math.exp(sign * sd);
    const fair0 = fairYes(u, m.markPrice, m.annualVol, v.daysLeft);
    const scenarios = [-1, 0, 1].map((k) => {
      const s1 = m.markPrice * Math.exp(k * sd);
      const f1 = fairYes(u, s1, m.annualVol, v.daysLeft);
      const betPnl = shares * (side === "YES" ? f1 - fair0 : fair0 - f1);
      const perpPnl = sign * notional * (s1 / m.markPrice - 1);
      return { k, s1, betPnl, perpPnl, net: betPnl + perpPnl };
    });
    return { shares, betDelta, notional, hedgeSide, target, sd, scenarios };
  }, [u, m, v.yesPrice, v.daysLeft, v.pool, side, amount]);

  if (!u) {
    return (
      <div className="rounded-xl border border-edge bg-card p-4 text-[12px] text-muted">
        <h4 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <GitCompareArrows className="size-4 text-brand" /> Cross-Market Hedge
        </h4>
        <p className="mt-2">This market has no perp underlying, so there is no direct delta hedge.</p>
      </div>
    );
  }
  if (!m || !calc) {
    return <div className="rounded-xl border border-edge bg-card p-4 text-[12px] text-muted">{u.symbol}-PERP feed unavailable: hedge cannot be priced right now.</div>;
  }

  const collateral = calc.notional / leverage;
  const negligible = calc.notional < 10;
  const hold = Math.max(1, Math.round(v.daysLeft * 24));
  const href = `/risk?${new URLSearchParams({
    market: u.symbol,
    side: calc.hedgeSide,
    collateral: collateral.toFixed(2),
    leverage: String(leverage),
    entry: String(Number(m.markPrice.toPrecision(6))),
    target: String(Number(calc.target.toPrecision(6))),
    hold: String(hold),
  }).toString()}`;

  return (
    <div className="rounded-xl border border-edge bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-[13px] font-semibold">
          <GitCompareArrows className="size-4 text-brand" /> Cross-Market Hedge Calculator
        </h4>
        <span className="text-[10px] text-faint">
          {fmtUsd(amount, { compact: true })} {side} ≈ {calc.shares.toLocaleString("en-US", { maximumFractionDigits: 0 })} shares
        </span>
      </div>
      <p className="mt-1 text-[11px] text-muted">
        Neutralize the {u.symbol} price exposure inside this bet so you keep only the mispricing edge.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="rounded-lg border border-edge bg-base/60 p-2.5">
          <div className="label text-[10px]">Bet delta</div>
          <div className={`num mt-0.5 text-[15px] font-semibold ${calc.betDelta >= 0 ? "text-pos" : "text-neg"}`}>
            {fmtUsd(calc.betDelta, { signed: true, compact: true })}
          </div>
          <div className="text-[10px] text-faint">per 100% log move in {u.symbol}</div>
        </div>
        <div className="rounded-lg border border-edge bg-base/60 p-2.5">
          <div className="label text-[10px]">Hedge</div>
          <div className={`num mt-0.5 text-[15px] font-semibold ${calc.hedgeSide === "LONG" ? "text-pos" : "text-neg"}`}>
            {negligible ? "None" : `${calc.hedgeSide} ${fmtUsd(calc.notional, { compact: true })}`}
          </div>
          <div className="text-[10px] text-faint">{u.symbol}-PERP notional</div>
        </div>
        <label className="rounded-lg border border-edge bg-base/60 p-2.5">
          <div className="label text-[10px]">Hedge leverage</div>
          <input
            type="number"
            min={1}
            max={20}
            step={0.5}
            value={leverage}
            onChange={(e) => setLeverage(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
            className="field num mt-1 px-2 py-1 text-xs"
          />
        </label>
        <div className="rounded-lg border border-edge bg-base/60 p-2.5">
          <div className="label text-[10px]">Collateral</div>
          <div className="num mt-0.5 text-[15px] font-semibold">{negligible ? "—" : fmtUsd(collateral)}</div>
          <div className="num text-[10px] text-faint">target {fmtPrice(calc.target)} (1σ)</div>
        </div>
      </div>

      <table className="num mt-3 w-full text-[11px]">
        <thead>
          <tr className="text-left text-faint">
            <th className="py-1 font-medium">{u.symbol} move</th>
            <th className="py-1 text-right font-medium">Bet P&amp;L</th>
            <th className="py-1 text-right font-medium">Perp P&amp;L</th>
            <th className="py-1 text-right font-medium">Net (mark-to-model)</th>
          </tr>
        </thead>
        <tbody>
          {calc.scenarios.map((r) => (
            <tr key={r.k} className="border-t border-edge">
              <td className="py-1.5">
                {r.k === 0 ? "flat" : `${r.k > 0 ? "+" : "−"}1σ`} <span className="text-faint">{fmtPrice(r.s1)}</span>
              </td>
              <td className={`py-1.5 text-right ${r.betPnl >= 0 ? "text-pos" : "text-neg"}`}>{fmtUsd(r.betPnl, { signed: true })}</td>
              <td className={`py-1.5 text-right ${r.perpPnl >= 0 ? "text-pos" : "text-neg"}`}>{negligible ? "—" : fmtUsd(r.perpPnl, { signed: true })}</td>
              <td className={`py-1.5 text-right font-semibold ${r.net >= 0 ? "text-pos" : "text-neg"}`}>{fmtUsd(negligible ? r.betPnl : r.net, { signed: true })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] text-faint">
        1σ = ±{fmtPct(calc.sd, 1)} over {v.daysLeft < 1 ? `${(v.daysLeft * 24).toFixed(1)}h` : `${v.daysLeft.toFixed(1)}d`}. Binary payoffs are non-linear, so the hedge is
        exact only for small moves; re-hedge as the price approaches the strike.
      </p>

      <Link
        href={negligible ? "#" : href}
        aria-disabled={negligible}
        className={`btn-primary mt-3 flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${negligible ? "pointer-events-none opacity-40" : ""}`}
      >
        Hedge on Perps: {calc.hedgeSide} {u.symbol}-PERP {leverage}x <ArrowRight className="size-3.5" />
      </Link>
      <p className="mt-2 text-center text-[11px] text-faint">
        Opens the Pre-Trade Calculator pre-filled. Already holding the perp?{" "}
        <Link href="/" className="text-soft underline-offset-2 hover:text-white hover:underline">
          Protect it in the Shield →
        </Link>
      </p>
    </div>
  );
}
