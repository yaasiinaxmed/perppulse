"use client";

import { fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import type { FeedStatus } from "@/lib/types";
import { useTerminal } from "./terminal-context";

function FeedDot({ name, what, f }: { name: string; what: string; f: FeedStatus }) {
  const color = f.ok ? "bg-pos" : f.lastOk ? "bg-warn" : "bg-neg";
  const state = f.ok ? "live" : f.lastOk ? `stale since ${new Date(f.lastOk).toLocaleTimeString()}` : "down";
  return (
    <span className="flex items-center gap-1.5" title={f.error ? `${name}: ${f.error}` : undefined}>
      <span className={`size-1.5 rounded-full ${color}`} />
      {name} <span className="text-faint/70">({what})</span>
      {!f.ok && <span className={f.lastOk ? "text-warn" : "text-neg"}>{state}</span>}
    </span>
  );
}

export function MarketStrip() {
  const { data, error, symbol, selectMarket } = useTerminal();
  if (!data) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="card h-[138px] animate-pulse" />
        ))}
        {error && <p className="col-span-full text-xs text-neg">Market feed unavailable, retrying…</p>}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {data.markets.map((m) => {
        const active = m.symbol === symbol;
        const up = m.change24h >= 0;
        return (
          <button
            key={m.symbol}
            onClick={() => selectMarket(m.symbol)}
            aria-pressed={active}
            className={`card p-3.5 text-left transition-colors ${active ? "border-brand/70 bg-raised" : "hover:border-edge-strong"}`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold">{m.perp}</span>
              <span className={`num text-xs ${up ? "text-pos" : "text-neg"}`}>{fmtPct(m.change24h, 2, true)}</span>
            </div>
            <div className="num mt-1.5 text-lg font-semibold">{fmtPrice(m.markPrice)}</div>
            <div className="mt-2 grid grid-cols-2 gap-x-2 text-[11px]">
              <span className="text-faint" title="Phoenix hourly funding">Phx funding/h</span>
              <span
                className={`num text-right ${m.fundingHourly == null ? "text-faint" : m.fundingHourly >= 0 ? "text-pos" : "text-neg"}`}
              >
                {m.fundingHourly == null ? "n/a" : fmtPct(m.fundingHourly, 4, true)}
              </span>
              <span className="text-faint">APR</span>
              <span
                className={`num text-right ${m.fundingAnnualized != null && Math.abs(m.fundingAnnualized) > 0.25 ? "text-warn" : "text-muted"}`}
              >
                {m.fundingAnnualized == null ? "n/a" : fmtPct(m.fundingAnnualized, 1, true)}
              </span>
              <span className="text-faint" title="Phoenix open interest">Phx OI</span>
              <span className="num text-right text-muted">{m.openInterestUsd == null ? "n/a" : fmtUsd(m.openInterestUsd, { compact: true })}</span>
              {m.jupiter ? (
                <>
                  <span className="text-faint">Jup borrow L/S</span>
                  <span className="num text-right text-muted">
                    {(m.jupiter.borrowHourlyLong * 100).toFixed(4)}/{(m.jupiter.borrowHourlyShort * 100).toFixed(4)}%
                  </span>
                </>
              ) : (
                <>
                  <span className="text-faint">Jup perps</span>
                  <span className="text-right text-faint">not listed</span>
                </>
              )}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px]">
              <span className={m.source === "live" ? "text-faint" : "text-warn"}>
                {m.source === "live" ? "Live" : m.source === "stale" ? "Stale: last good feed" : "Partial feed"}
              </span>
              <span className="num text-faint" title={m.volSource === "realized-30d" ? "30-day realized volatility" : "Fallback volatility assumption"}>
                σ {(m.annualVol * 100).toFixed(0)}%{m.volSource === "assumption" ? "*" : ""}
              </span>
            </div>
          </button>
        );
      })}
      {data.unavailable.map((s) => (
        <div key={s} className="card grid place-items-center p-3.5 text-center">
          <div>
            <div className="text-[13px] font-semibold text-muted">{s}-PERP</div>
            <div className="mt-1 text-[11px] text-neg">Feed unavailable</div>
            <div className="mt-0.5 text-[10px] text-faint">Hidden until a live price returns</div>
          </div>
        </div>
      ))}
      <p className="col-span-full -mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-faint">
        <FeedDot name="Jupiter Perps" what="mark · 24h · borrow" f={data.feeds.jupiterPerps} />
        <FeedDot name="Phoenix" what="funding · OI · σ · limits" f={data.feeds.phoenix} />
        <FeedDot name="Jupiter Price" what="JUP · JTO spot" f={data.feeds.jupiterPrice} />
        <span>· updated {new Date(data.updatedAt).toLocaleTimeString()}</span>
      </p>
    </div>
  );
}
