"use client";

import { Sigma } from "lucide-react";
import { useMemo, useState } from "react";
import { fmtPct, fmtUsd } from "@/lib/format";
import { decayPool, lvrRisk, poolFromMarket, poolValue, quoteTrade, type Outcome } from "@/lib/pm-amm";

/**
 * pm-AMM sandbox: the same math PerpPulse runs on live PREDICT pools, on a hypothetical pool with
 * realistic depth, so the time-decaying liquidity story is visible even when live pools are thin.
 * Clearly labelled as a simulation; nothing here is presented as live.
 */

const HORIZON_DAYS = 30;
const FEE_BPS = 200; // PREDICT swap fee
const DEPTHS = [1_000, 10_000, 100_000];
const SIZES = [100, 1_000, 5_000];
const TIMES: { label: string; days: number }[] = [
  { label: "30d", days: 30 },
  { label: "7d", days: 7 },
  { label: "1d", days: 1 },
  { label: "6h", days: 0.25 },
  { label: "1h", days: 1 / 24 },
];
/** Sample points for the curve (days remaining), dense near expiry where liquidity collapses. */
const CURVE_DAYS = [30, 27, 24, 21, 18, 15, 12, 10, 8, 6, 5, 4, 3, 2.5, 2, 1.5, 1, 0.75, 0.5, 0.25, 1 / 24];

const fmtTau = (d: number) => (d >= 1 ? `${+d.toFixed(1)}d` : `${Math.round(d * 24)}h`);

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-white/[0.08] bg-[#0b0d12] p-3">
      <div className="label text-[10px]">{label}</div>
      <div className="num mt-0.5 text-[15px] font-semibold text-white">{value}</div>
      {sub && <div className="num mt-0.5 text-[10px] text-zinc-500">{sub}</div>}
    </div>
  );
}

function Seg<T extends string | number>({ options, value, onChange, fmt }: { options: T[]; value: T; onChange: (v: T) => void; fmt: (v: T) => string }) {
  return (
    <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-lg border border-white/[0.08] bg-[#0b0d12] p-1 text-[11px]">
      {options.map((o) => (
        <button
          key={String(o)}
          onClick={() => onChange(o)}
          className={`num rounded-md px-2 py-1 font-medium ${value === o ? "bg-white text-black" : "text-zinc-400 hover:text-white"}`}
        >
          {fmt(o)}
        </button>
      ))}
    </div>
  );
}

// ---- chart: slippage vs time to expiry (single series) ----
const W = 640;
const H = 220;
const PAD = { l: 44, r: 16, t: 14, b: 28 };

function SlippageCurve({ points, selected }: { points: { days: number; slip: number; leff: number }[]; selected: number }) {
  const [hover, setHover] = useState<number | null>(null);
  // x: days remaining, reversed so time flows left → right toward expiry; sqrt scale shows the last day clearly.
  const sx = (d: number) => PAD.l + (1 - Math.sqrt(d / HORIZON_DAYS)) * (W - PAD.l - PAD.r);
  const yMax = Math.max(0.01, ...points.map((p) => p.slip)) * 1.1;
  const sy = (v: number) => H - PAD.b - (v / yMax) * (H - PAD.t - PAD.b);
  const path = points.map((p, i) => `${i ? "L" : "M"}${sx(p.days).toFixed(1)},${sy(p.slip).toFixed(1)}`).join(" ");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const sel = points.reduce((best, p) => (Math.abs(p.days - selected) < Math.abs(best.days - selected) ? p : best), points[0]);
  const hp = hover != null ? points[hover] : null;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(sx(p.days) - x) < Math.abs(sx(points[best].days) - x)) best = i;
    });
    setHover(best);
  };

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label="Slippage for the chosen trade size as time to expiry runs out"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} stroke="rgba(255,255,255,0.06)" />
            <text x={PAD.l - 8} y={sy(t) + 3} textAnchor="end" className="fill-zinc-500 font-mono text-[10px]">
              {fmtPct(t, t < 0.1 ? 1 : 0)}
            </text>
          </g>
        ))}
        {TIMES.map((t) => (
          <text key={t.label} x={sx(t.days)} y={H - 8} textAnchor="middle" className="fill-zinc-500 font-mono text-[10px]">
            {t.label}
          </text>
        ))}
        <path d={path} fill="none" stroke="#8b5cf6" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={sx(sel.days)} cy={sy(sel.slip)} r={4.5} fill="#8b5cf6" stroke="#11141b" strokeWidth={2} />
        {hp && (
          <g>
            <line x1={sx(hp.days)} x2={sx(hp.days)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(255,255,255,0.25)" strokeDasharray="3 3" />
            <circle cx={sx(hp.days)} cy={sy(hp.slip)} r={5} fill="#8b5cf6" stroke="#11141b" strokeWidth={2} />
          </g>
        )}
      </svg>
      {hp && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-md border border-white/[0.12] bg-[#171b24] px-2.5 py-1.5 text-[11px] shadow-lg"
          style={{ left: `${(sx(hp.days) / W) * 100}%`, transform: `translateX(${sx(hp.days) > W * 0.6 ? "-105%" : "8px"})` }}
        >
          <div className="font-medium text-white">{fmtTau(hp.days)} to expiry</div>
          <div className="num text-zinc-300">slippage {fmtPct(hp.slip, 2)}</div>
          <div className="num text-zinc-500">L_eff {fmtUsd(hp.leff, { compact: true })}</div>
        </div>
      )}
    </div>
  );
}

export function PmAmmExplainer({ live }: { live: { open: number; funded: number; largestPoolUsd: number | null } | null }) {
  const [price, setPrice] = useState(50);
  const [depth, setDepth] = useState(10_000);
  const [size, setSize] = useState(1_000);
  const [days, setDays] = useState(7);
  const [side, setSide] = useState<Outcome>("YES");

  // One pool with fixed base liquidity L, valued at `depth` with 30 days left, then aged toward expiry.
  const base = useMemo(() => poolFromMarket(price / 100, depth, HORIZON_DAYS), [price, depth]);
  const now = useMemo(() => decayPool(base, HORIZON_DAYS - days), [base, days]);
  const quote = useMemo(() => quoteTrade(now, side, size, FEE_BPS), [now, side, size]);
  const lvr = lvrRisk(now);
  const points = useMemo(
    () =>
      CURVE_DAYS.map((d) => {
        const p = decayPool(base, HORIZON_DAYS - d);
        return { days: d, slip: quoteTrade(p, side, size, FEE_BPS).slippagePct, leff: p.Leff };
      }),
    [base, side, size],
  );
  const thin = live != null && (live.largestPoolUsd ?? 0) < 1_000;

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 font-heading text-xl font-medium text-white">
            <Sigma className="size-5 text-violet-400" /> How pm-AMM prices your trade
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            PREDICT&apos;s pm-AMM shrinks liquidity as the market nears its end: L_eff = L·√(T − t). The same trade costs more slippage every day,
            which protects LPs from late, informed flow. Move the clock and watch.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
          <span className="size-1.5 rounded-full bg-amber-400" /> Simulation · hypothetical pool
        </span>
      </div>

      {live && (
        <p className="mt-3 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] leading-relaxed text-zinc-400">
          <span className="font-medium text-zinc-200">Live on mainnet right now:</span> {live.open} open PREDICT market{live.open === 1 ? "" : "s"},{" "}
          {live.funded} with liquidity
          {live.largestPoolUsd != null ? `, largest pool ${fmtUsd(live.largestPoolUsd)}` : ""}.{" "}
          {thin
            ? "Pools that thin make any real-size trade all slippage. That is PREDICT's current on-chain state, not a bug, so this sandbox runs the identical math at a depth you choose."
            : "The sandbox runs the identical math the live markets below use, at a depth you choose."}
        </p>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block lg:col-span-1">
          <span className="label text-[10px]">YES price · {price}%</span>
          <input type="range" min={5} max={95} value={price} onChange={(e) => setPrice(Number(e.target.value))} className="mt-2 w-full" aria-label="YES price" />
        </label>
        <div>
          <span className="label text-[10px]">Pool value at 30d</span>
          <div className="mt-1">
            <Seg options={DEPTHS} value={depth} onChange={setDepth} fmt={(v) => fmtUsd(v, { compact: true })} />
          </div>
        </div>
        <div>
          <span className="label text-[10px]">Trade size</span>
          <div className="mt-1">
            <Seg options={SIZES} value={size} onChange={setSize} fmt={(v) => fmtUsd(v, { compact: true })} />
          </div>
        </div>
        <div>
          <span className="label text-[10px]">Side</span>
          <div className="mt-1">
            <Seg options={["YES", "NO"] as Outcome[]} value={side} onChange={setSide} fmt={(v) => `Buy ${v}`} />
          </div>
        </div>
        <div>
          <span className="label text-[10px]">Time to expiry</span>
          <div className="mt-1">
            <Seg options={TIMES.map((t) => t.days)} value={days} onChange={setDays} fmt={(v) => TIMES.find((t) => t.days === v)!.label} />
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <div className="mb-1 flex items-baseline justify-between">
            <span className="text-[12px] font-medium text-zinc-300">
              Slippage on a {fmtUsd(size, { compact: true })} {side} buy as expiry approaches
            </span>
            <span className="text-[10px] text-zinc-500">fee-inclusive · hover for values</span>
          </div>
          <SlippageCurve points={points} selected={days} />
        </div>
        <div className="grid grid-cols-2 content-start gap-2 lg:col-span-2">
          <Stat label="L_eff = L·√(T−t)" value={fmtUsd(now.Leff, { compact: true })} sub={`${fmtPct(now.Leff / base.Leff, 0)} of 30d liquidity`} />
          <Stat label="Slippage" value={fmtPct(quote.slippagePct, 2)} sub={`avg ${(quote.avgPrice * 100).toFixed(2)}¢ vs ${(quote.startPrice * 100).toFixed(1)}¢`} />
          <Stat label="Price impact" value={`${(quote.priceImpact * 100).toFixed(2)}pt`} sub={`YES ${fmtPct(price / 100, 0)} → ${fmtPct(quote.yesAfter, 1)}`} />
          <Stat label="Swap fee (2%)" value={fmtUsd(quote.feeUsd)} sub={`${quote.sharesOut.toFixed(1)} shares out`} />
          <Stat label="LP loss (LVR) / day" value={fmtPct(lvr.dailyLvrPct, 2)} sub={`${fmtUsd(lvr.dailyLvrUsd)} · ${lvr.level.toLowerCase()}`} />
          <Stat label="Pool value now" value={fmtUsd(poolValue(now), { compact: true })} sub="V = L_eff·φ(u)" />
        </div>
      </div>

      <div className="mt-4 grid gap-2 text-[11px] text-zinc-400 md:grid-cols-4">
        {[
          ["Price", "P(YES) = Φ((y − x) / L_eff)"],
          ["Liquidity", "L_eff = L · √(T − t)"],
          ["Pool value", "V = L_eff · φ(u),  u = Φ⁻¹(P)"],
          ["LVR", "≈ V ÷ (2·(T − t)) per day"],
        ].map(([k, f]) => (
          <div key={k} className="rounded-lg border border-white/[0.06] px-3 py-2">
            <span className="text-zinc-500">{k}</span>
            <div className="num mt-0.5 text-zinc-200">{f}</div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-zinc-500">
        Holding a YES/NO position? Open a market below for its live quote, a one-signature PREDICT swap, and a cross-market hedge: shares × dP/d ln S
        sized on the opposite SOL/BTC/ETH perp, which then opens in the Pre-Trade Calculator or the Shield.
      </p>
    </section>
  );
}
