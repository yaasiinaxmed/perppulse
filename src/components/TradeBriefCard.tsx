"use client";

import { Check, FileText, Loader2, Lock, Sparkles, Unlock, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fmtUsd } from "@/lib/format";
import { simulate } from "@/lib/risk";
import type { Brief } from "@/lib/types";
import { useTerminal } from "./terminal-context";

export type BriefRequest = { kind: "perp"; symbol: string; position: unknown } | { kind: "prediction"; id: string };

export async function requestBrief(body: BriefRequest, signal?: AbortSignal): Promise<Brief> {
  const res = await fetch("/api/brief", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Brief failed");
  return (await res.json()) as Brief;
}

const TONE = {
  pos: "border-pos/40 bg-pos/10 text-pos",
  neg: "border-neg/50 bg-neg/10 text-neg",
  warn: "border-warn/50 bg-warn/10 text-warn",
} as const;

export function BriefView({ brief }: { brief: Brief }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`rounded-md border px-2 py-1 text-[11px] font-bold tracking-wide ${TONE[brief.tone]}`}>{brief.verdict}</span>
        <span className="flex items-center gap-1 text-[11px] text-faint">
          {brief.engine === "openai" ? <Sparkles className="size-3 text-brand" /> : null}
          {brief.engine === "openai" ? "OpenAI" : "Quant rules engine (OpenAI unavailable)"} · {new Date(brief.generatedAt).toLocaleTimeString()}
        </span>
      </div>
      <p className="text-xs text-muted">{brief.subject}</p>
      {[
        ["Market & funding read", brief.marketRead],
        ["Asymmetric edge / catalyst", brief.edge],
        ["Primary trap", brief.trap],
      ].map(([h, body]) => (
        <div key={h}>
          <h4 className="label">{h}</h4>
          <p className="mt-1 text-[13px] leading-relaxed text-ink/90">{body}</p>
        </div>
      ))}
      <div>
        <h4 className="label">Pre-trade checklist</h4>
        <ul className="mt-2 space-y-1.5">
          {brief.checklist.map((c) => (
            <li key={c.item} className="flex items-center gap-2 text-[13px]">
              <span className={`grid size-4.5 place-items-center rounded ${c.pass ? "bg-pos/15 text-pos" : "bg-neg/15 text-neg"}`}>
                {c.pass ? <Check className="size-3" strokeWidth={3} /> : <X className="size-3" strokeWidth={3} />}
              </span>
              <span className={c.pass ? "text-ink/90" : "text-ink"}>{c.item}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-lg border border-brand/30 bg-brand/10 p-3 text-[13px] text-ink">
        <span className="label mr-2 text-brand">Sizing</span>
        {brief.sizing}
      </div>
    </div>
  );
}

/** Debounce before a position edit triggers a new brief. */
const AUTO_DELAY_MS = 900;

export function BriefPanel({
  request,
  title = "AI Trade & Risk Brief",
  footer,
}: {
  request: BriefRequest | null;
  title?: string;
  footer?: React.ReactNode;
}) {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = request ? JSON.stringify(request) : null;

  // Regenerate automatically whenever the position changes; stale requests are aborted.
  useEffect(() => {
    if (!key) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        setBrief(await requestBrief(JSON.parse(key) as BriefRequest, ctrl.signal));
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "Brief failed");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, AUTO_DELAY_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [key]);

  return (
    <div className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold">
          <FileText className="size-4 text-brand" />
          {title}
        </h3>
        <span className="flex items-center gap-1.5 text-[11px] text-faint">
          {loading ? (
            <>
              <Loader2 className="size-3.5 animate-spin text-brand" /> Updating…
            </>
          ) : (
            <>
              <span className="pulse-dot size-1.5 rounded-full bg-pos" /> Auto-updates as you edit
            </>
          )}
        </span>
      </div>
      <div className={`mt-4 transition-opacity ${loading && brief ? "opacity-60" : ""}`}>
        {error && <p className="mb-2 text-xs text-neg">{error}</p>}
        {brief ? (
          <BriefView brief={brief} />
        ) : (
          <div className="space-y-3" aria-label="Generating brief">
            {[70, 95, 85, 60, 90].map((w, i) => (
              <div key={i} className="h-3 animate-pulse rounded bg-raised" style={{ width: `${w}%` }} />
            ))}
          </div>
        )}
      </div>
      {footer}
    </div>
  );
}

/**
 * Pre-Trade Risk Guard: the trader locks max leverage and max collateral at risk
 * before entering. The simulator flags any later edit that breaches the guard.
 */
function PlanLock() {
  const { market, input, symbol, plan, lockPlan, unlockPlan } = useTerminal();
  const sim = useMemo(() => (market && input.entry > 0 ? simulate(input, market) : null), [market, input]);
  const suggestedLev = sim ? Math.min(sim.recommendedMaxLeverage, sim.volAdjustedMaxLeverage) : 5;
  const [maxLev, setMaxLev] = useState<string>("");
  const [maxRisk, setMaxRisk] = useState<string>("");
  const levValue = maxLev === "" ? suggestedLev : Number(maxLev);
  const riskValue = maxRisk === "" ? input.collateral : Number(maxRisk);
  const active = plan && plan.symbol === symbol ? plan : null;

  if (active) {
    const levOk = input.leverage <= active.maxLeverage;
    const riskOk = input.collateral <= active.maxRiskUsd;
    const ok = levOk && riskOk;
    return (
      <div className={`mt-5 rounded-xl border p-3 ${ok ? "border-pos/40 bg-pos/5" : "border-neg/50 bg-neg/10"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold">
            <Lock className={`size-3.5 ${ok ? "text-pos" : "text-neg"}`} /> Risk Guard locked · {active.symbol}-PERP {active.direction}
          </span>
          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${ok ? "border-pos/40 text-pos" : "border-neg/50 text-neg"}`}>
            {ok ? "WITHIN GUARD" : "GUARD BREACH"}
          </span>
        </div>
        <div className="num mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
          <span className="text-muted">Max leverage</span>
          <span className={`text-right ${levOk ? "" : "text-neg"}`}>
            {input.leverage}x / {active.maxLeverage}x
          </span>
          <span className="text-muted">Max collateral at risk</span>
          <span className={`text-right ${riskOk ? "" : "text-neg"}`}>
            {fmtUsd(input.collateral)} / {fmtUsd(active.maxRiskUsd)}
          </span>
        </div>
        <div className="mt-2 flex items-center justify-between text-[10px] text-faint">
          <span>Locked {new Date(active.lockedAt).toLocaleString()} · saved in this browser</span>
          <button onClick={unlockPlan} className="flex items-center gap-1 text-muted hover:text-ink">
            <Unlock className="size-3" /> Unlock
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-5 rounded-xl border border-edge bg-base/60 p-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold">
        <Lock className="size-3.5 text-brand" /> Lock Pre-Trade Risk Guard
      </div>
      <p className="mt-1 text-[11px] text-muted">Commit to limits before you click. PerpPulse flags any later edit that breaks them.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label text-[10px]">Max leverage</span>
          <input
            type="number"
            min={1}
            step={0.5}
            value={maxLev === "" ? String(suggestedLev) : maxLev}
            onChange={(e) => setMaxLev(e.target.value)}
            className="field num mt-1 py-1.5 text-xs"
          />
        </label>
        <label className="block">
          <span className="label text-[10px]">Max collateral at risk</span>
          <div className="relative mt-1">
            <span className="num pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">$</span>
            <input
              type="number"
              min={1}
              value={maxRisk === "" ? String(input.collateral) : maxRisk}
              onChange={(e) => setMaxRisk(e.target.value)}
              className="field num py-1.5 pl-7 text-xs"
            />
          </div>
        </label>
      </div>
      <button
        disabled={!(levValue >= 1) || !(riskValue > 0)}
        onClick={() =>
          lockPlan({ symbol, direction: input.direction, maxLeverage: levValue, maxRiskUsd: riskValue, lockedAt: Date.now() })
        }
        className="btn-primary mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold disabled:opacity-50"
      >
        <Lock className="size-3.5" /> Lock guard: ≤ {levValue}x, ≤ {fmtUsd(riskValue)} at risk
      </button>
      {sim && (
        <p className="mt-1.5 text-[10px] text-faint">
          Suggested {suggestedLev}x = the lower of the 15%-buffer cap ({sim.recommendedMaxLeverage}x) and the vol-adjusted cap ({sim.volAdjustedMaxLeverage}x).
        </p>
      )}
    </div>
  );
}

/** Perp brief for the position in the simulator, with the Pre-Trade Risk Guard. */
export function TradeBriefCard() {
  const { symbol, input } = useTerminal();
  const ready = input.entry > 0 && input.exit > 0 && input.collateral > 0;
  return <BriefPanel request={ready ? { kind: "perp", symbol, position: input } : null} footer={<PlanLock />} />;
}
