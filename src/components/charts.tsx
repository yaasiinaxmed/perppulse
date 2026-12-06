"use client";

import { fmtPct, fmtPrice } from "@/lib/format";
import type { FundingPoint, PositionInput, SimResult } from "@/lib/types";

const W = 640;
const H = 220;
const PAD = { l: 8, r: 8, t: 18, b: 26 };

/** Net PnL at expiry across a price range, with entry/liq/target markers. */
export function PayoffChart({ input, sim, mark }: { input: PositionInput; sim: SimResult; mark: number }) {
  const dir = input.direction === "LONG" ? 1 : -1;
  const pts = [input.entry, input.exit, sim.liqPrice, mark].filter((x) => Number.isFinite(x) && x > 0);
  let lo = Math.min(...pts);
  let hi = Math.max(...pts);
  const span = Math.max(hi - lo, input.entry * 0.04);
  lo = Math.max(0, lo - span * 0.25);
  hi = hi + span * 0.25;
  const pnlAt = (p: number) => {
    const liquidated = dir === 1 ? p <= sim.liqPrice : p >= sim.liqPrice;
    return liquidated ? -input.collateral : dir * (p - input.entry) * sim.size - sim.fundingCost - sim.fees;
  };
  const N = 120;
  const series = Array.from({ length: N + 1 }, (_, i) => {
    const p = lo + ((hi - lo) * i) / N;
    return { p, v: pnlAt(p) };
  });
  const vMin = Math.min(...series.map((s) => s.v), -input.collateral * 0.1);
  const vMax = Math.max(...series.map((s) => s.v), input.collateral * 0.1);
  const x = (p: number) => PAD.l + ((p - lo) / (hi - lo)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - vMin) / (vMax - vMin)) * (H - PAD.t - PAD.b);
  const zero = y(0);
  const path = series.map((s, i) => `${i ? "L" : "M"}${x(s.p).toFixed(1)},${y(s.v).toFixed(1)}`).join("");
  const area = `${path}L${x(hi)},${zero}L${x(lo)},${zero}Z`;

  const markers = [
    { p: sim.liqPrice, label: "LIQ", color: "var(--color-neg)" },
    { p: input.entry, label: "ENTRY", color: "var(--color-muted)" },
    { p: input.exit, label: "TARGET", color: "var(--color-pos)" },
  ].filter((m) => m.p >= lo && m.p <= hi);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Net PnL by exit price">
      <defs>
        <clipPath id="above">
          <rect x="0" y="0" width={W} height={zero} />
        </clipPath>
        <clipPath id="below">
          <rect x="0" y={zero} width={W} height={H - zero} />
        </clipPath>
      </defs>
      <line x1={PAD.l} x2={W - PAD.r} y1={zero} y2={zero} stroke="var(--color-edge-strong)" strokeDasharray="3 4" />
      <path d={area} fill="var(--color-pos)" opacity="0.12" clipPath="url(#above)" />
      <path d={area} fill="var(--color-neg)" opacity="0.14" clipPath="url(#below)" />
      <path d={path} fill="none" stroke="var(--color-pos)" strokeWidth="2" clipPath="url(#above)" />
      <path d={path} fill="none" stroke="var(--color-neg)" strokeWidth="2" clipPath="url(#below)" />
      {/* Liquidation zone shading */}
      {sim.liqPrice >= lo && sim.liqPrice <= hi && (
        <rect
          x={dir === 1 ? PAD.l : x(sim.liqPrice)}
          width={dir === 1 ? x(sim.liqPrice) - PAD.l : W - PAD.r - x(sim.liqPrice)}
          y={PAD.t}
          height={H - PAD.t - PAD.b}
          fill="var(--color-neg)"
          opacity="0.06"
        />
      )}
      {markers.map((m, i) => (
        <g key={m.label}>
          <line x1={x(m.p)} x2={x(m.p)} y1={PAD.t} y2={H - PAD.b} stroke={m.color} strokeWidth="1" strokeDasharray="2 3" />
          <text
            x={x(m.p)}
            y={H - 8}
            textAnchor={x(m.p) < 60 ? "start" : x(m.p) > W - 60 ? "end" : "middle"}
            fontSize="10"
            fill={m.color}
            className="num"
            dy={i === 1 ? 0 : 0}
          >
            {m.label} {fmtPrice(m.p)}
          </text>
        </g>
      ))}
      {mark >= lo && mark <= hi && <circle cx={x(mark)} cy={y(pnlAt(mark))} r="3.5" fill="var(--color-brand)" />}
      <text x={PAD.l} y={12} fontSize="10" fill="var(--color-faint)">
        Net PnL at exit (after funding & fees) · ● mark
      </text>
    </svg>
  );
}

/** Hourly funding bars over the last 72h. */
export function FundingChart({ history }: { history: FundingPoint[] }) {
  const h = 120;
  if (history.length === 0) return null;
  const maxAbs = Math.max(...history.map((p) => Math.abs(p.rate)), 1e-6);
  const mid = h / 2;
  const bw = W / history.length;
  const avg = history.reduce((s, p) => s + p.rate, 0) / history.length;
  const positiveShare = history.filter((p) => p.rate > 0).length / history.length;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${h}`} className="h-auto w-full" role="img" aria-label="Hourly funding, last 72 hours">
        <line x1="0" x2={W} y1={mid} y2={mid} stroke="var(--color-edge-strong)" />
        {history.map((p, i) => {
          const bh = (Math.abs(p.rate) / maxAbs) * (mid - 6);
          return (
            <rect
              key={p.t}
              x={i * bw + 0.5}
              width={Math.max(1, bw - 1.5)}
              y={p.rate >= 0 ? mid - bh : mid}
              height={Math.max(0.5, bh)}
              rx="1"
              fill={p.rate >= 0 ? "var(--color-pos)" : "var(--color-neg)"}
              opacity={0.85}
            >
              <title>{`${new Date(p.t).toLocaleString()} · ${fmtPct(p.rate, 4)}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-muted">
        <span>
          72h avg <span className={`num ${avg >= 0 ? "text-pos" : "text-neg"}`}>{fmtPct(avg, 4, true)}/h</span>
        </span>
        <span>
          ≈ <span className="num">{fmtPct(avg * 8760, 1, true)}</span> APR
        </span>
        <span>
          Longs paid <span className="num">{fmtPct(positiveShare, 0)}</span> of hours
        </span>
      </div>
    </div>
  );
}
