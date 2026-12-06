"use client";

import { ChevronDown, ExternalLink, Loader2, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fmtPct, fmtUsd } from "@/lib/format";
import type { Outcome } from "@/lib/pm-amm";
import type { Brief, PredictionCategory, PredictionSignal, PredictionsResponse, PredictionView } from "@/lib/types";
import { CrossMarketHedge } from "./cross-market-hedge";
import { PmAmmExplainer } from "./pm-amm-explainer";
import { PmAmmSimulator } from "./pm-amm-simulator";
import { PredictTradePanel } from "./predict-trade-panel";
import { BriefView, requestBrief } from "./TradeBriefCard";

const SIGNAL_STYLE: Record<PredictionSignal, string> = {
  "YES UNDERPRICED": "border-pos/40 bg-pos/10 text-pos",
  "YES OVERPRICED": "border-neg/50 bg-neg/10 text-neg",
  "CROWDED CONSENSUS": "border-warn/50 bg-warn/10 text-warn",
  "MOMENTUM SPIKE": "border-warn/50 bg-warn/10 text-warn",
  "FAIRLY PRICED": "border-edge-strong bg-raised text-muted",
  "NO QUANT MODEL": "border-edge bg-base text-faint",
};

const FILTERS: ("All" | PredictionCategory)[] = ["All", "Price milestone", "Solana ecosystem", "Macro", "Other"];
const VENUE = { predict: "PREDICT" } as const;

const timeLeft = (d: number) => (d < 1 ? `${(d * 24).toFixed(1)}h left` : `${d.toFixed(0)}d left`);

/** Implied vs model bar: track 0–100%, fill = implied, tick = fair value. */
function OddsBar({ v }: { v: PredictionView }) {
  return (
    <div className="relative h-2 w-full rounded-full bg-raised">
      <div className="absolute inset-y-0 left-0 rounded-full bg-brand/70" style={{ width: `${v.yesPrice * 100}%` }} />
      {v.fairValue != null && (
        <div
          className={`absolute -top-1 h-4 w-0.5 rounded ${(v.edge ?? 0) >= 0 ? "bg-pos" : "bg-neg"}`}
          style={{ left: `calc(${v.fairValue * 100}% - 1px)` }}
          title={`Model fair ${fmtPct(v.fairValue, 0)}`}
        />
      )}
    </div>
  );
}

function Drawer({ v }: { v: PredictionView }) {
  const [side, setSide] = useState<Outcome>(v.bestSide ?? "YES");
  // Size the what-if to the pool: a $2,500 ticket means nothing against a $10 pool.
  const [amount, setAmount] = useState(v.pool ? Math.max(1, Math.min(2500, Math.round((v.depthUsd ?? 10) / 2))) : 2500);
  const [brief, setBrief] = useState<Brief | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    requestBrief({ kind: "prediction", id: v.id }, ctrl.signal)
      .then(setBrief)
      .catch((e) => !ctrl.signal.aborted && setError(e instanceof Error ? e.message : "Brief failed"));
    return () => ctrl.abort();
  }, [v.id]);

  return (
    <div className="grid gap-4 border-t border-edge bg-base/40 px-4 py-4 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <PmAmmSimulator v={v} side={side} setSide={setSide} amount={amount} setAmount={setAmount} />
      </div>
      <div className="space-y-4 lg:col-span-5">
        <PredictTradePanel v={v} side={side} setSide={setSide} />
        <CrossMarketHedge v={v} side={side} amount={amount} />
      </div>
      <div className="space-y-3 text-[13px] lg:col-span-4">
        <div>
          <h4 className="label">Model basis</h4>
          <p className="mt-1 leading-relaxed text-ink/85">{v.modelNote}</p>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <span className="text-muted">Pool</span>
          <span className="num text-right">{v.pool ? `${v.pool.marketPda.slice(0, 4)}…${v.pool.marketPda.slice(-4)}` : "unfunded"}</span>
          <span className="text-muted">Best side</span>
          <span className={`num text-right font-semibold ${v.bestSide === "YES" ? "text-pos" : v.bestSide === "NO" ? "text-neg" : "text-faint"}`}>
            {v.bestSide ?? "—"}
          </span>
          <span className="text-muted">Payoff multiple</span>
          <span className="num text-right">{v.payoffMultiple != null ? `${v.payoffMultiple.toFixed(2)}x` : "—"}</span>
          <span className="text-muted">¼-Kelly stake</span>
          <span className="num text-right">{v.kellyQuarter != null ? fmtPct(v.kellyQuarter, 1) : "—"}</span>
          <span className="text-muted">LP shares</span>
          <span className="num text-right">{v.pool ? v.pool.totalLpShares.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "0"}</span>
        </div>
        <a href={v.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-brand hover:underline">
          Market account on Solscan <ExternalLink className="size-3" />
        </a>
      </div>
      <div className="lg:col-span-8">
        {!brief && !error && (
          <p className="flex items-center gap-2 text-xs text-muted">
            <Loader2 className="size-3.5 animate-spin" /> Generating risk brief…
          </p>
        )}
        {error && <p className="text-xs text-neg">{error}</p>}
        {brief && <BriefView brief={brief} />}
      </div>
    </div>
  );
}

function Row({ v, defaultOpen = false }: { v: PredictionView; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [wasDefault, setWasDefault] = useState(defaultOpen);
  if (wasDefault !== defaultOpen) {
    setWasDefault(defaultOpen);
    if (defaultOpen) setOpen(true);
  }
  const edgePts = v.edge != null ? v.edge * 100 : null;
  return (
    <div className="border-t border-edge first:border-t-0">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="grid w-full gap-3 px-4 py-4 text-left transition-colors hover:bg-raised/50 md:grid-cols-12 md:items-center"
      >
        <div className="md:col-span-4">
          <div className="text-[13px] font-medium leading-snug">{v.question}</div>
          <div className="mt-1 flex flex-wrap gap-x-1.5 text-[11px] text-faint">
            <span className="rounded border border-edge px-1 text-[10px] text-muted">{VENUE[v.source]}</span>
            <span>{v.category}</span>·<span>{timeLeft(v.daysLeft)}</span>·
            <span>
              {v.depthUsd != null ? `pool ${fmtUsd(v.depthUsd, { compact: true })}` : "no liquidity yet"}
            </span>
            {v.depthUsd != null && v.depthUsd < 100 && (
              <span
                title="A pool this small turns any real-size trade into slippage. The sandbox above shows the same math at realistic depth."
                className="rounded border border-amber-500/30 bg-amber-500/10 px-1 text-[10px] text-amber-300"
              >
                thin pool
              </span>
            )}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 md:col-span-3">
          <div>
            <div className="label">Yes</div>
            <div className="num font-semibold">{fmtPct(v.yesPrice, 0)}</div>
          </div>
          <div>
            <div className="label">No</div>
            <div className="num font-semibold text-muted">{fmtPct(1 - v.yesPrice, 0)}</div>
          </div>
          <div>
            <div className="label">24h Δ</div>
            <div
              className={`num font-semibold ${v.delta24h == null ? "text-faint" : v.delta24h > 0 ? "text-pos" : v.delta24h < 0 ? "text-neg" : "text-muted"}`}
            >
              {v.delta24h == null ? "n/a" : `${v.delta24h > 0 ? "+" : ""}${(v.delta24h * 100).toFixed(0)}pt`}
            </div>
          </div>
        </div>
        <div className="md:col-span-3">
          <div className="flex items-baseline justify-between text-[11px]">
            <span className="text-muted">
              Model <span className="num text-ink">{v.fairValue != null ? fmtPct(v.fairValue, 0) : "—"}</span>
            </span>
            {edgePts != null ? (
              <span className={`num font-semibold ${edgePts >= 0 ? "text-pos" : "text-neg"}`}>
                {edgePts >= 0 ? "+" : ""}
                {edgePts.toFixed(1)}pt edge
              </span>
            ) : (
              <span className="text-faint">no model</span>
            )}
          </div>
          <div className="mt-2">
            <OddsBar v={v} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 md:col-span-2 md:justify-end">
          <span className={`rounded-md border px-2 py-1 text-[10px] font-bold tracking-wide ${SIGNAL_STYLE[v.signal]}`}>{v.signal}</span>
          <ChevronDown className={`size-4 shrink-0 text-faint transition-transform ${open ? "rotate-180" : ""}`} />
        </div>
      </button>
      {open && <Drawer v={v} />}
    </div>
  );
}

function FeedBadge({ name, f }: { name: string; f: PredictionsResponse["feeds"]["predict"] }) {
  const tone = f.ok ? "border-pos/40 text-pos" : f.lastOk ? "border-warn/50 text-warn" : "border-neg/50 text-neg";
  const label = f.ok ? `on-chain · ${f.count} open` : f.lastOk ? `stale · ${f.count}` : "unreachable";
  const via = f.provider ? `read via ${f.provider === "alchemy" ? "Alchemy" : f.provider === "public" ? "public mainnet RPC (Alchemy free tier rate-limits getProgramAccounts)" : "custom RPC"}` : undefined;
  return (
    <span className={`flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${tone}`} title={f.error ?? via}>
      <span className={`size-1.5 rounded-full ${f.ok ? "bg-pos" : f.lastOk ? "bg-warn" : "bg-neg"}`} />
      {name} {label}
    </span>
  );
}

export function PredictionsScanner() {
  const [data, setData] = useState<PredictionsResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/predictions");
        if (!res.ok) throw new Error();
        const json = (await res.json()) as PredictionsResponse;
        if (alive) {
          setData(json);
          setLoadError(false);
        }
      } catch {
        if (alive) setLoadError(true);
      }
    };
    load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  // Tradable pools with a quant model first, then by |edge|, then pool value.
  const views = useMemo(() => {
    const rank = (v: PredictionView) => (v.pool ? 2 : 0) + (v.edge != null ? 1 : 0);
    return [...(data?.predictions ?? [])].sort(
      (a, b) => rank(b) - rank(a) || Math.abs(b.edge ?? 0) - Math.abs(a.edge ?? 0) || (b.depthUsd ?? -1) - (a.depthUsd ?? -1),
    );
  }, [data]);
  // Expand the top market once on first load so its pm-AMM, trade and hedge panels are visible immediately.
  const [autoOpenId, setAutoOpenId] = useState<string | null>(null);
  if (autoOpenId == null && views.length > 0) setAutoOpenId(views[0].id);
  const shown = filter === "All" ? views : views.filter((v) => v.category === filter);
  const modelled = views.filter((v) => v.edge != null).sort((a, b) => Math.abs(b.edge!) - Math.abs(a.edge!));
  const mispriced = modelled.filter((v) => Math.abs(v.edge!) >= 0.04);
  const best = modelled[0];
  const crowded = views.filter((v) => v.signal === "CROWDED CONSENSUS" || v.signal === "MOMENTUM SPIKE").length;
  const funded = views.filter((v) => v.pool && (v.depthUsd ?? 0) > 0);
  const live = data
    ? { open: views.length, funded: funded.length, largestPoolUsd: funded.length ? Math.max(...funded.map((v) => v.depthUsd ?? 0)) : null }
    : null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="card p-4">
          <div className="label">Open PREDICT markets</div>
          <div className="num mt-1 text-xl font-semibold">
            {data ? views.length : "—"}
            {data && <span className="ml-1 text-xs font-normal text-faint">{data.feeds.predict.settled} settled</span>}
          </div>
        </div>
        <div className="card p-4">
          <div className="label">Mispriced (≥4pt)</div>
          <div className="num mt-1 text-xl font-semibold text-pos">
            {data ? mispriced.length : "—"}
            <span className="ml-1 text-xs font-normal text-faint">of {modelled.length} modelled</span>
          </div>
        </div>
        <div className="card p-4">
          <div className="label">Crowding flags</div>
          <div className="num mt-1 text-xl font-semibold text-warn">{data ? crowded : "—"}</div>
        </div>
        <div className="card p-4">
          <div className="label">Largest edge</div>
          <div className={`num mt-1 text-xl font-semibold ${best && best.edge! >= 0 ? "text-pos" : "text-neg"}`}>
            {best ? `${best.edge! >= 0 ? "+" : ""}${(best.edge! * 100).toFixed(1)}pt ${best.bestSide}` : "—"}
          </div>
        </div>
      </div>

      <PmAmmExplainer live={live} />

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge px-4 py-3">
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium ${filter === f ? "bg-white text-black" : "text-muted hover:text-ink"}`}
              >
                {f}
                {data && <span className="num ml-1 text-faint">{f === "All" ? views.length : views.filter((v) => v.category === f).length}</span>}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data && (
              <>
                <FeedBadge name="PREDICT pm-AMM" f={data.feeds.predict} />
              </>
            )}
            <span className="flex items-center gap-1.5 text-[11px] text-faint">
              <Sparkles className="size-3 text-brand" /> Click a market for pm-AMM, hedge &amp; brief
            </span>
          </div>
        </div>
        {!data ? (
          <div className="p-10 text-center text-sm text-muted">{loadError ? "Solana RPC unreachable, retrying…" : "Reading PREDICT pools on Solana mainnet…"}</div>
        ) : shown.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted">
            No open {filter === "All" ? "" : `${filter.toLowerCase()} `}PREDICT markets on-chain right now
            {data.feeds.predict.settled > 0 ? ` (${data.feeds.predict.settled} settled or expired).` : "."}
            {!data.feeds.predict.ok && <div className="mt-1 text-xs text-faint">RPC: {data.feeds.predict.error ?? "unreachable"}</div>}
          </div>
        ) : (
          shown.map((v) => <Row key={v.id} v={v} defaultOpen={v.id === autoOpenId} />)
        )}
      </div>
      <p className="text-[11px] leading-relaxed text-faint">
        Markets are read every 60s straight from PREDICT&apos;s pm-AMM program on Solana mainnet: YES = Φ((y − x)/L_eff) with reserves rescaled
        to now by L₀·√(T − t), and pool value V = L_eff·φ(u). PerpPulse is an analytics layer over these pools; trades execute on PREDICT.
        Price-market fair values use a lognormal close or barrier-touch model on the live Jupiter/Phoenix mark and 30-day realized volatility;
        other markets show on-chain odds only.
      </p>
    </div>
  );
}
