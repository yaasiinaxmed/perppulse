"use client";

import { Info } from "lucide-react";
import { useMemo, useState } from "react";
import { fmtPct, fmtUsd } from "@/lib/format";
import {
  breakEvenSize,
  edgeAfterSlippage,
  lvrRisk,
  maxSizeBeforeEdgeVanishes,
  impliedProbability,
  normPdf,
  poolFromChain,
  poolFromMarket,
  quoteTrade,
  type LvrLevel,
  type Outcome,
} from "@/lib/pm-amm";
import type { PredictionView } from "@/lib/types";

const PRESETS = [500, 2500, 10_000];
const LVR_TONE: Record<LvrLevel, string> = {
  LOW: "border-pos/40 bg-pos/10 text-pos",
  MODERATE: "border-warn/40 bg-warn/10 text-warn",
  HIGH: "border-warn/60 bg-warn/15 text-warn",
  SEVERE: "border-neg/50 bg-neg/10 text-neg",
};

function Cell({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "pos" | "neg" | "warn" }) {
  const c = tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : tone === "warn" ? "text-warn" : "text-ink";
  return (
    <div className="rounded-lg border border-edge bg-base/60 p-2.5">
      <div className="label text-[10px]">{label}</div>
      <div className={`num mt-0.5 text-[15px] font-semibold ${c}`}>{value}</div>
      {sub && <div className="num mt-0.5 text-[10px] text-faint">{sub}</div>}
    </div>
  );
}

const pts = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}pt`;

export function PmAmmSimulator({
  v,
  side,
  setSide,
  amount,
  setAmount,
}: {
  v: PredictionView;
  side: Outcome;
  setSide: (s: Outcome) => void;
  amount: number;
  setAmount: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(amount));
  const [showMethod, setShowMethod] = useState(false);
  // Fair value: the quant model when one exists, otherwise the trader's own estimate (starts at market).
  const [fairDraft, setFairDraft] = useState(((v.fairValue ?? v.yesPrice) * 100).toFixed(1));
  const fair = Math.min(0.99, Math.max(0.01, Number(fairDraft) / 100 || v.yesPrice));
  // On-chain PREDICT pool when the market is funded; otherwise a clearly labelled hypothetical pool
  // (what an LP depth of $X would quote), so the analytics never pretend liquidity exists.
  const onchain = v.pool;
  const [hypoDepth, setHypoDepth] = useState(10_000);
  const feeBps = onchain?.feeBps ?? 200;
  const pool = useMemo(
    () => (onchain ? poolFromChain(onchain) : poolFromMarket(v.yesPrice, hypoDepth, v.daysLeft)),
    [onchain, v.yesPrice, hypoDepth, v.daysLeft],
  );
  const implied = impliedProbability(pool.x, pool.y, pool.Leff);
  const quote = useMemo(() => quoteTrade(pool, side, amount, feeBps), [pool, side, amount, feeBps]);
  const edge = edgeAfterSlippage(quote, fair);
  const maxSize = useMemo(() => maxSizeBeforeEdgeVanishes(pool, side, fair, feeBps), [pool, side, fair, feeBps]);
  const beSize = useMemo(() => breakEvenSize(pool, side, fair, feeBps), [pool, side, fair, feeBps]);
  const lvr = lvrRisk(pool);
  // Size ladder scaled to the pool: $500–$10K against a $3 pool only shows a saturated curve.
  const presets = useMemo(() => {
    const value = onchain ? pool.Leff * normPdf((pool.y - pool.x) / pool.Leff) : null;
    if (value == null || value >= 2_000) return PRESETS;
    const nice = (n: number) => (n < 10 ? Math.max(1, Math.round(n)) : n < 100 ? Math.round(n / 5) * 5 : Math.round(n / 50) * 50);
    return [...new Set([nice(value * 0.1), nice(value * 0.5), nice(value * 2)])];
  }, [onchain, pool]);
  const ladder = presets.map((a) => {
    const q = quoteTrade(pool, side, a, feeBps);
    return { a, q, e: edgeAfterSlippage(q, fair) };
  });

  const setSize = (n: number) => {
    setAmount(n);
    setDraft(String(n));
  };

  return (
    <div className="rounded-xl border border-edge bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[13px] font-semibold">pm-AMM Trade &amp; Slippage Simulator</h4>
        <div className="relative">
          <button
            onClick={() => setShowMethod((s) => !s)}
            onMouseEnter={() => setShowMethod(true)}
            onMouseLeave={() => setShowMethod(false)}
            aria-expanded={showMethod}
            className="flex items-center gap-1 rounded-md border border-brand/40 bg-brand/10 px-2 py-0.5 text-[10px] font-bold tracking-wide text-brand"
          >
            <Info className="size-3" /> PREDICT pm-AMM INVARIANT
          </button>
          {showMethod && (
            <div className="absolute right-0 z-30 mt-2 w-80 rounded-xl border border-edge bg-raised p-3 text-[11px] leading-relaxed text-ink/90 shadow-2xl shadow-black/60">
              <p>
                Quotes come from the <b>pm-AMM</b> invariant (Moallemi &amp; Robinson, Paradigm 2024) as deployed by <b>PREDICT</b> on Solana
                (program GV1F…N16y). PerpPulse reads each pool on-chain and analyses execution; trades settle on PREDICT. Reserves x (YES) and y
                (NO) satisfy
              </p>
              <p className="num my-1.5 rounded bg-base px-2 py-1 text-[10px]">(y−x)·Φ((y−x)/L√τ) + L√τ·φ((y−x)/L√τ) − y = 0</p>
              <p>
                with YES price P = Φ((y−x)/L√τ). Liquidity decays as L·√(T−t), so LPs lose a steady 1/(2τ) of pool value per day to LVR
                instead of being run over at expiry. Buys route through complete sets ($1 USDC → 1 YES + 1 NO) after PREDICT&apos;s 2% fee on the
                USDC leg, which is included in every quote below.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-edge bg-base p-1 text-xs">
          {(["YES", "NO"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setSide(s)}
              aria-pressed={side === s}
              className={`rounded-md px-3 py-1.5 font-semibold ${
                side === s ? (s === "YES" ? "bg-pos/15 text-pos" : "bg-neg/15 text-neg") : "text-muted hover:text-ink"
              }`}
            >
              Buy {s}
            </button>
          ))}
        </div>
        <label className="min-w-[150px] flex-1">
          <span className="label text-[10px]">Trade size (USDC)</span>
          <div className="relative mt-1">
            <span className="num pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">$</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                const n = Number(e.target.value);
                if (Number.isFinite(n) && n >= 0) setAmount(n);
              }}
              className="field num py-1.5 pl-7 text-xs"
            />
          </div>
        </label>
        <div className="flex gap-1">
          {presets.map((p) => (
            <button
              key={p}
              onClick={() => setSize(p)}
              className={`num rounded-md border px-2 py-1.5 text-[11px] ${amount === p ? "border-brand/60 text-ink" : "border-edge text-muted hover:text-ink"}`}
            >
              {fmtUsd(p, { compact: true }).replace(".00", "")}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-faint">
        <label className="flex items-center gap-1.5">
          {v.fairValue != null ? "Model fair YES" : "Your fair YES"}
          <input
            type="number"
            min={1}
            max={99}
            step={0.5}
            value={fairDraft}
            onChange={(e) => setFairDraft(e.target.value)}
            className="field num w-20 px-2 py-1 text-[11px]"
          />
          %
        </label>
        {onchain ? (
          <span className="flex items-center gap-1.5">
            <span className="rounded border border-pos/40 px-1 text-[10px] font-semibold text-pos">ON-CHAIN POOL</span>
            {fmtUsd(v.depthUsd, { compact: true })} pool value · {(onchain.feeBps / 100).toFixed(0)}% swap fee
          </span>
        ) : (
          <label className="flex items-center gap-1.5">
            <span className="rounded border border-warn/50 px-1 text-[10px] font-semibold text-warn">NO ON-CHAIN LIQUIDITY</span>
            hypothetical pool value $
            <input
              type="number"
              min={100}
              step={1000}
              value={hypoDepth}
              onChange={(e) => setHypoDepth(Math.max(100, Number(e.target.value) || 100))}
              className="field num w-24 px-2 py-1 text-[11px]"
            />
          </label>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Cell label="Implied probability" value={fmtPct(implied, 1)} sub="P = Φ((y − x) / L_eff)" />
        <Cell
          label="Time-decay liquidity"
          value={fmtUsd(pool.Leff, { compact: true })}
          sub={`L_eff = L√(T−t) · L ${fmtUsd(pool.L, { compact: true })}/√day`}
        />
        <Cell label="Reserves YES / NO" value={`${fmtUsd(pool.x, { compact: true })} / ${fmtUsd(pool.y, { compact: true })}`} sub={`${pool.tauDays.toFixed(2)}d to expiry`} />
        <Cell label="Fee on this trade" value={fmtUsd(quote.feeUsd)} sub={`${(feeBps / 100).toFixed(0)}% of USDC leg`} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-3">
        <Cell
          label="Effective entry price"
          value={`$${quote.avgPrice.toFixed(4)}`}
          sub={`${quote.sharesOut.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${side} shares · start $${quote.startPrice.toFixed(4)}`}
        />
        <Cell
          label="Slippage (incl. fee)"
          value={fmtPct(quote.slippagePct, 2)}
          tone={quote.slippagePct > 0.03 ? "neg" : quote.slippagePct > 0.01 ? "warn" : "pos"}
          sub={`price impact ${pts(quote.priceImpact)} → YES ${fmtPct(quote.yesAfter, 1)}`}
        />
        <Cell
          label="Net edge after slippage"
          value={pts(edge.netEdge)}
          tone={edge.netEdge > 0 ? "pos" : "neg"}
          sub={`EV ${fmtUsd(edge.evUsd, { signed: true })} (${fmtPct(edge.evPct, 1, true)})`}
        />
        <Cell
          label="Max size before edge vanishes"
          value={maxSize > 0 ? fmtUsd(maxSize, { compact: true }) : "No edge"}
          tone={maxSize > 0 ? (amount > maxSize ? "warn" : "pos") : "neg"}
          sub={maxSize > 0 ? `price hits fair ${fmtPct(side === "YES" ? fair : 1 - fair, 1)} · EV=0 at ${fmtUsd(beSize, { compact: true })}` : `fair value favors ${side === "YES" ? "NO" : "YES"}`}
        />
        <div className="col-span-2 rounded-lg border border-edge bg-base/60 p-2.5">
          <div className="flex items-center justify-between">
            <span className="label text-[10px]">Pool time-decay LVR risk</span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${LVR_TONE[lvr.level]}`}>
              {lvr.level} · {lvr.score}/100
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
            <div
              className={`h-full rounded-full ${lvr.score < 25 ? "bg-pos" : lvr.score < 75 ? "bg-warn" : "bg-neg"}`}
              style={{ width: `${Math.max(3, lvr.score)}%` }}
            />
          </div>
          <div className="num mt-1.5 flex flex-wrap justify-between gap-x-3 text-[10px] text-faint">
            <span>LVR {fmtPct(lvr.dailyLvrPct, 2)}/day ≈ {fmtUsd(lvr.dailyLvrUsd, { compact: true })}</span>
            <span>depth in 7d {lvr.depthIn7d > 0 ? fmtPct(lvr.depthIn7d, 0) : "resolved"}</span>
            <span>{v.daysLeft.toFixed(1)}d to T</span>
          </div>
        </div>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="num w-full text-[11px]">
          <thead>
            <tr className="text-left text-faint">
              <th className="py-1 font-medium">Size ({side})</th>
              <th className="py-1 text-right font-medium">Avg price</th>
              <th className="py-1 text-right font-medium">Slippage</th>
              <th className="py-1 text-right font-medium">Net edge</th>
              <th className="py-1 text-right font-medium">EV</th>
            </tr>
          </thead>
          <tbody>
            {ladder.map(({ a, q, e }) => (
              <tr key={a} className="border-t border-edge">
                <td className="py-1.5">{fmtUsd(a, { compact: true }).replace(".00", "")}</td>
                <td className="py-1.5 text-right">${q.avgPrice.toFixed(4)}</td>
                <td className="py-1.5 text-right">{fmtPct(q.slippagePct, 2)}</td>
                <td className={`py-1.5 text-right ${e.netEdge > 0 ? "text-pos" : "text-neg"}`}>{pts(e.netEdge)}</td>
                <td className={`py-1.5 text-right ${e.evUsd > 0 ? "text-pos" : "text-neg"}`}>{fmtUsd(e.evUsd, { signed: true })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
