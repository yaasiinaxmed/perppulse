"use client";

import { useMemo, useState } from "react";
import { fmtPct, fmtUsd } from "@/lib/format";
import { deRiskPlan, simulate, volAdjustedBuffer } from "@/lib/risk";
import { VENUES } from "@/lib/venues";
import { useTerminal } from "./terminal-context";

/** Pre-trade de-risk plan for the simulated trade: top up collateral or cut size to reach a safe buffer. */
export function DeRiskPlanCard() {
  const { market, input, updatePosition } = useTerminal();
  const [bufferMode, setBufferMode] = useState<"fixed" | "vol">("fixed");
  const sim = useMemo(() => (market && input.entry > 0 ? simulate(input, market) : null), [market, input]);
  const buffer = sim ? (bufferMode === "vol" ? volAdjustedBuffer(sim) : 0.15) : 0.15;
  const plan = useMemo(() => (sim && market ? deRiskPlan(input, market, sim, buffer) : null), [sim, market, input, buffer]);
  if (!sim || !plan) return null;

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-semibold text-white">De-risk plan for this trade</h3>
          <p className="mt-0.5 text-xs text-muted">Simulated trade only. To fix a live on-chain position, use the Shield.</p>
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-edge bg-base p-1 text-[11px]">
          {(
            [
              ["fixed", "15% buffer"],
              ["vol", `Vol-adjusted ${fmtPct(volAdjustedBuffer(sim), 0)}`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setBufferMode(k)}
              className={`rounded-md px-2 py-1 font-medium ${bufferMode === k ? "bg-white text-black" : "text-muted hover:text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-edge bg-base/60 p-3">
          <div className="label text-[10px]">Simulated trade · {VENUES[sim.venue].name}</div>
          <div className={`num mt-1 text-[17px] font-semibold ${plan.alreadySafe ? "text-pos" : "text-neg"}`}>
            {fmtPct(sim.distanceAfterHoldPct, 2)} <span className="text-xs font-normal text-muted">to liq</span>
          </div>
          <div className="num mt-0.5 text-[11px] text-faint">
            target ≥ {fmtPct(plan.targetBuffer, 1)} · {plan.alreadySafe ? "buffer OK" : "below target"}
          </div>
        </div>
        <div className="rounded-xl border border-edge bg-base/60 p-3">
          <div className="label text-[10px]">Option A · top up collateral</div>
          <div className={`num mt-1 text-[17px] font-semibold ${plan.topUpUsd > 0 ? "text-warn" : "text-pos"}`}>
            {plan.topUpUsd > 0 ? `+${fmtUsd(plan.topUpUsd)}` : "None needed"}
          </div>
          <div className="num mt-0.5 flex items-center justify-between text-[11px] text-faint">
            <span>→ {plan.leverageAfterTopUp.toFixed(2)}x at same size</span>
            {plan.topUpUsd > 0 && (
              <button
                className="text-brand hover:underline"
                onClick={() => updatePosition({ collateral: +plan.requiredCollateral.toFixed(2), leverage: +plan.leverageAfterTopUp.toFixed(2) })}
              >
                apply
              </button>
            )}
          </div>
        </div>
        <div className="rounded-xl border border-edge bg-base/60 p-3">
          <div className="label text-[10px]">Option B · cut size</div>
          <div className={`num mt-1 text-[17px] font-semibold ${plan.reduceNotionalUsd > 0 ? "text-warn" : "text-pos"}`}>
            {plan.reduceNotionalUsd > 0 ? `−${fmtUsd(plan.reduceNotionalUsd, { compact: true })}` : "None needed"}
          </div>
          <div className="num mt-0.5 flex items-center justify-between text-[11px] text-faint">
            <span>
              close {fmtPct(plan.reduceFraction, 0)} → {plan.leverageAfterReduce.toFixed(2)}x
            </span>
            {plan.reduceNotionalUsd > 0 && (
              <button className="text-brand hover:underline" onClick={() => updatePosition({ leverage: Math.max(1, Math.floor(plan.leverageAfterReduce * 100) / 100) })}>
                apply
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
