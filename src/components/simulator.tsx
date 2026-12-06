"use client";

import { AlertTriangle, ShieldCheck, Skull } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fmtHours, fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import { SAFE_BUFFER, simulate } from "@/lib/risk";
import type { Direction, SimResult } from "@/lib/types";
import { VENUE_IDS, VENUES, resolveVenue } from "@/lib/venues";
import { PayoffChart } from "./charts";
import { useTerminal } from "./terminal-context";

function NumberField({
  label,
  value,
  onChange,
  prefix,
  suffix,
  step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  prefix?: string;
  suffix?: React.ReactNode;
  step?: number;
}) {
  const [draft, setDraft] = useState(value ? String(value) : "");
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    if (Number(draft) !== value) setDraft(value ? String(value) : "");
  }
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="relative mt-1.5">
        {prefix && <span className="num pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">{prefix}</span>}
        <input
          type="number"
          inputMode="decimal"
          step={step ?? "any"}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isFinite(n) && n >= 0) onChange(n);
          }}
          className={`field num ${prefix ? "pl-7" : ""} ${suffix ? "pr-20" : ""}`}
        />
        {suffix && <div className="absolute right-1.5 top-1/2 -translate-y-1/2">{suffix}</div>}
      </div>
    </label>
  );
}

const VERDICT_STYLE = {
  SAFE_BUFFER: { cls: "border-pos/40 bg-pos/10 text-pos", Icon: ShieldCheck },
  TIGHT_MARGIN: { cls: "border-neg/50 bg-neg/10 text-neg", Icon: Skull },
  FUNDING_DRAG_TRAP: { cls: "border-warn/50 bg-warn/10 text-warn", Icon: AlertTriangle },
} as const;

function Stat({ label, value, tone, sub }: { label: string; value: string; tone?: "pos" | "neg" | "warn"; sub?: string }) {
  const color = tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : tone === "warn" ? "text-warn" : "text-ink";
  return (
    <div className="rounded-xl border border-edge bg-base/60 p-3">
      <div className="label">{label}</div>
      <div className={`num mt-1 text-[17px] font-semibold ${color}`}>{value}</div>
      {sub && <div className="num mt-0.5 text-[11px] text-faint">{sub}</div>}
    </div>
  );
}

function MarginBar({ sim }: { sim: SimResult }) {
  const pct = sim.marginHealth * 100;
  const color = sim.distanceAfterHoldPct < SAFE_BUFFER * 0.5 ? "bg-neg" : sim.distanceAfterHoldPct < SAFE_BUFFER ? "bg-warn" : "bg-pos";
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="label">Margin health</span>
        <span className="num text-xs text-muted">
          {fmtPct(sim.distanceAfterHoldPct, 2)} to liquidation · target ≥ {fmtPct(SAFE_BUFFER, 0)}
        </span>
      </div>
      <div className="relative mt-2 h-2.5 overflow-hidden rounded-full bg-raised">
        <div className={`h-full rounded-full ${color} transition-all duration-500`} style={{ width: `${Math.max(2, pct)}%` }} />
        <div className="absolute inset-y-0 w-px bg-ink/60" style={{ left: `${(SAFE_BUFFER / 0.3) * 100}%` }} title="15% safe buffer" />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-faint">
        <span>Liquidation</span>
        <span>15% buffer</span>
        <span>30%+</span>
      </div>
    </div>
  );
}

export function Simulator() {
  const { market, position, input, updatePosition, presetTick, plan, symbol } = useTerminal();
  const activePlan = plan && plan.symbol === symbol ? plan : null;
  const levBreach = activePlan != null && position.leverage > activePlan.maxLeverage;
  const riskBreach = activePlan != null && position.collateral > activePlan.maxRiskUsd;
  const sim = useMemo(() => (market && input.entry > 0 ? simulate(input, market) : null), [market, input]);
  const venueQ = market ? resolveVenue(market, position.venue) : null;
  const venueMax = venueQ?.maxLeverage ?? 50;
  const sliderMax = Math.max(2, Math.min(250, venueMax));
  const [flash, setFlash] = useState(false);
  const [seenTick, setSeenTick] = useState(presetTick);
  if (seenTick !== presetTick) {
    setSeenTick(presetTick);
    if (presetTick) setFlash(true);
  }
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 2000);
    return () => clearTimeout(t);
  }, [flash, presetTick]);

  const setDirection = (d: Direction) => {
    if (d === position.direction) return;
    // Mirror the target around entry so the trade idea flips with the side.
    const exit = position.entry > 0 ? Number((2 * position.entry - position.exit).toPrecision(6)) : position.exit;
    updatePosition({ direction: d, exit: exit > 0 ? exit : position.exit });
  };

  return (
    <section id="simulator" className="grid scroll-mt-24 gap-4 lg:grid-cols-12">
      <div className={`card p-5 lg:col-span-4 ${flash ? "flash" : ""}`}>
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Position</h2>
          <span className="num text-xs text-muted">{market?.perp ?? "—"}</span>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-edge bg-base p-1">
          {(["LONG", "SHORT"] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDirection(d)}
              aria-pressed={position.direction === d}
              className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                position.direction === d ? (d === "LONG" ? "bg-pos/15 text-pos" : "bg-neg/15 text-neg") : "text-muted hover:text-ink"
              }`}
            >
              {d}
            </button>
          ))}
        </div>
        <div className="mt-4 space-y-4">
          <NumberField label="Collateral" prefix="$" value={position.collateral} onChange={(v) => updatePosition({ collateral: v })} />
          <div>
            <div className="flex items-baseline justify-between">
              <span className="label">Leverage</span>
              <span
                className={`num text-sm font-semibold ${levBreach ? "text-neg" : position.leverage > venueMax ? "text-warn" : ""}`}
              >
                {position.leverage}x
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={sliderMax}
              step={sliderMax > 60 ? 1 : 0.5}
              value={position.leverage}
              onChange={(e) => updatePosition({ leverage: Number(e.target.value) })}
              className="mt-2 w-full"
              aria-label="Leverage"
            />
            {activePlan && (
              <div className="relative h-0">
                <div
                  className="absolute -top-[18px] h-3 w-0.5 rounded bg-warn"
                  style={{ left: `calc(${((Math.min(activePlan.maxLeverage, sliderMax) - 1) / (sliderMax - 1)) * 100}% - 1px)` }}
                  title={`Locked plan max ${activePlan.maxLeverage}x`}
                />
              </div>
            )}
            <div className="num flex justify-between text-[10px] text-faint">
              <span>1x</span>
              <span>
                {VENUES[venueQ?.venue ?? position.venue].name} max {venueMax}x
                {activePlan ? <span className="text-warn"> · guard ≤ {activePlan.maxLeverage}x</span> : null}
              </span>
              <span>{sliderMax}x</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Entry" prefix="$" value={position.entry} onChange={(v) => updatePosition({ entry: v })} />
            <NumberField label="Target exit" prefix="$" value={position.exit} onChange={(v) => updatePosition({ exit: v })} />
          </div>
          {market && (
            <button
              onClick={() => updatePosition({ entry: Number(market.markPrice.toPrecision(6)) })}
              className="-mt-2 text-[11px] text-brand hover:underline"
            >
              Use mark {fmtPrice(market.markPrice)}
            </button>
          )}
          <div>
            <span className="label">Venue</span>
            <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl border border-edge bg-base p-1 text-xs">
              {VENUE_IDS.map((v) => {
                const q = market?.venues[v];
                const active = (venueQ?.venue ?? position.venue) === v;
                return (
                  <button
                    key={v}
                    disabled={!q}
                    onClick={() => updatePosition({ venue: v })}
                    aria-pressed={active}
                    title={q ? VENUES[v].blurb : `${market?.symbol} is not listed on ${VENUES[v].name}`}
                    className={`rounded-lg px-2 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      active ? "bg-white text-black" : "text-muted hover:text-ink"
                    }`}
                  >
                    <span className="block font-medium">{VENUES[v].name}</span>
                    <span className={`num block text-[10px] ${active ? "text-zinc-600" : "text-faint"}`}>
                      {q ? `${q.maxLeverage}x · ${(q.takerFeeBps / 100).toFixed(3)}% fee` : "not listed"}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[10px] text-faint">
              {venueQ
                ? `${VENUES[venueQ.venue].kind === "pool" ? "Pool" : "Orderbook"} venue: ${VENUES[venueQ.venue].carryKind === "borrow" ? "hourly borrow fee on every position" : "directional hourly funding"}, maintenance ${(venueQ.maintenanceMarginBps / 100).toFixed(2)}% of notional${venueQ.params === "live" ? "" : ` (${venueQ.params} parameters)`}.`
                : "No venue lists this market right now."}
            </p>
          </div>
          <NumberField
            label="Hold duration"
            value={position.holdValue}
            onChange={(v) => updatePosition({ holdValue: v })}
            suffix={
              <div className="flex rounded-md border border-edge bg-card p-0.5 text-[11px]">
                {(["hours", "days"] as const).map((u) => (
                  <button
                    key={u}
                    onClick={() => updatePosition({ holdUnit: u })}
                    className={`rounded px-2 py-0.5 ${position.holdUnit === u ? "bg-white text-black" : "text-faint"}`}
                  >
                    {u === "hours" ? "Hrs" : "Days"}
                  </button>
                ))}
              </div>
            }
          />
        </div>
        {sim && (
          <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-edge pt-4 text-xs">
            <span className="text-muted">Notional</span>
            <span className="num text-right">{fmtUsd(sim.notional)}</span>
            <span className="text-muted">Size</span>
            <span className="num text-right">
              {sim.size.toLocaleString("en-US", { maximumFractionDigits: sim.size > 100 ? 0 : 4 })} {market?.symbol}
            </span>
            <span className="text-muted">Maint. margin</span>
            <span className="num text-right">{fmtPct(sim.mmr, 2)}</span>
          </div>
        )}
      </div>

      <div className="card p-5 lg:col-span-8">
        {!sim || !market ? (
          <div className="grid h-full min-h-[300px] place-items-center text-sm text-muted">Loading live market data…</div>
        ) : (
          renderOutputs(sim)
        )}
      </div>
    </section>
  );

  function renderOutputs(sim: SimResult) {
    const v = VERDICT_STYLE[sim.verdict];
    const holdLabel = fmtHours(input.holdHours);
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold">Liquidation &amp; Funding Risk</h2>
            <p className="mt-0.5 text-xs text-muted">
              Isolated margin · {holdLabel} hold ·{" "}
              {sim.carryAvailable ? (
                <>
                  {VENUES[sim.venue].name} {sim.carryKind === "borrow" ? "borrow fee" : "funding"} at <span className="num">{fmtPct(sim.carryHourly, 4)}/h</span>
                </>
              ) : (
                <span className="text-warn">carry excluded (feed unavailable)</span>
              )}{" "}
              · σ {(market!.annualVol * 100).toFixed(0)}% {market!.volSource === "realized-30d" ? "30d realized" : "assumed"}
            </p>
          </div>
          <div className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-bold tracking-wide ${v.cls}`}>
            <v.Icon className="size-4" />
            {sim.verdictLabel}
          </div>
        </div>

        {(levBreach || riskBreach) && activePlan && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-neg/50 bg-neg/10 px-3 py-2 text-[12px] text-neg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              <b>RISK GUARD BREACH.</b>{" "}
              {levBreach && `Leverage ${position.leverage}x exceeds your locked ${activePlan.maxLeverage}x guard. `}
              {riskBreach && `Collateral ${fmtUsd(position.collateral)} exceeds your ${fmtUsd(activePlan.maxRiskUsd)} risk limit. `}
              Guard locked {new Date(activePlan.lockedAt).toLocaleString()}; stick to it or unlock it deliberately.
            </span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="Liquidation price"
            value={fmtPrice(sim.liqPriceAfterHold)}
            tone={sim.distanceAfterHoldPct < SAFE_BUFFER ? "neg" : undefined}
            sub={sim.liqPriceAfterHold !== sim.liqPrice ? `at entry ${fmtPrice(sim.liqPrice)}` : "static (no funding drain)"}
          />
          <Stat
            label="Distance to liq"
            value={fmtPct(sim.distanceAfterHoldPct, 2)}
            tone={sim.distanceAfterHoldPct < SAFE_BUFFER * 0.5 ? "neg" : sim.distanceAfterHoldPct < SAFE_BUFFER ? "warn" : "pos"}
            sub={`${(Math.abs(Math.log(1 - sim.distanceAfterHoldPct)) / sim.holdSigmaPct).toFixed(2)}σ over hold`}
          />
          <Stat
            label="Net PnL at target"
            value={fmtUsd(sim.netPnl, { signed: true })}
            tone={sim.netPnl >= 0 ? "pos" : "neg"}
            sub={`ROE ${fmtPct(sim.roe, 1, true)}`}
          />
          <Stat
            label={sim.carryKind === "borrow" ? "Borrow fee drag" : "Funding drag"}
            value={fmtUsd(-sim.fundingCost, { signed: true })}
            tone={sim.fundingCost > 0 ? (sim.verdict === "FUNDING_DRAG_TRAP" ? "warn" : "neg") : "pos"}
            sub={sim.fundingShareOfProfit != null ? `${fmtPct(sim.fundingShareOfProfit, 0)} of gross profit` : sim.fundingCost < 0 ? "you receive funding" : `over ${holdLabel}`}
          />
          <Stat label="Gross PnL" value={fmtUsd(sim.grossPnl, { signed: true })} tone={sim.grossPnl >= 0 ? "pos" : "neg"} />
          <Stat
            label="Fees (open + close)"
            value={fmtUsd(-sim.fees, { signed: true })}
            sub={`${fmtPct(sim.feeRate, 3)} ${VENUES[sim.venue].name} per side`}
          />
          <Stat
            label="Liq touch odds"
            value={fmtPct(sim.liqTouchProb, 0)}
            tone={sim.liqTouchProb > 0.25 ? "neg" : sim.liqTouchProb > 0.1 ? "warn" : "pos"}
            sub={`1σ move ±${fmtPct(sim.holdSigmaPct, 1)}`}
          />
          <Stat
            label="Max leverage"
            value={`${sim.recommendedMaxLeverage}x`}
            tone={input.leverage > sim.recommendedMaxLeverage ? "warn" : "pos"}
            sub={`vol-adjusted ${sim.volAdjustedMaxLeverage}x`}
          />
        </div>

        <MarginBar sim={sim} />

        <div className="rounded-xl border border-edge bg-base/60 p-3">
          <PayoffChart input={input} sim={sim} mark={market!.markPrice} />
        </div>

        <ul className="space-y-1.5">
          {sim.guidance.map((g) => (
            <li key={g} className="flex gap-2 text-[13px] leading-relaxed text-ink/90">
              <span className={`mt-[7px] size-1.5 shrink-0 rounded-full ${sim.verdict === "SAFE_BUFFER" ? "bg-pos" : sim.verdict === "TIGHT_MARGIN" ? "bg-neg" : "bg-warn"}`} />
              {g}
            </li>
          ))}
        </ul>
      </div>
    );
  }
}
