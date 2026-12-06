"use client";

import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  FlaskConical,
  Loader2,
  PenLine,
  PlusCircle,
  Scissors,
  Search,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useNow, useOrigin } from "@/lib/client-hooks";
import { fmtNum, fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import {
  blinkUrl,
  MIN_CUT_USD,
  MIN_TOPUP_USDC,
  rescueActionUrl,
  SOURCE_LABEL,
  type BuiltRescue,
  type RescueAfter,
  type RescueMode,
  type ShieldPosition,
} from "@/lib/shield-types";
import { isBase58Address } from "@/lib/wallet-client";
import type { FeedStatus, NetworkStatus } from "@/lib/types";
import { useNetworkStatus } from "./header";
import { useTerminal } from "./terminal-context";
import { WatchdogCard } from "./watchdog-card";
import { useWalletSession } from "./wallet-session";

interface LookupRequest {
  owner: string;
  buffer: number;
  /** Background refresh: keeps the selection and marks data Stale on failure. */
  silent?: boolean;
  sampleWallet?: boolean;
  n: number;
}

interface SimResult {
  ok: boolean;
  err: string | null;
  logs: string[];
  unitsConsumed: number | null;
  provider: string;
}

/** Positions older than this are shown as Stale (auto-refresh runs every 30 s). */
const STALE_MS = 75_000;
const REFRESH_MS = 30_000;
const PROVIDER_LABEL = { alchemy: "Alchemy RPC", custom: "Custom RPC", public: "Public RPC (fallback)" } as const;

/** Rose below half the buffer, amber below it, emerald at it (0.05-pt tolerance: fees move the estimate by hundredths). */
export const distTone = (d: number | null, buffer = 0.15) =>
  d == null ? "text-faint" : d < buffer / 2 ? "text-neg" : d < buffer - 0.0005 ? "text-warn" : "text-pos";

type BadgeTone = "live" | "stale" | "down" | "preview" | "idle";
const BADGE: Record<BadgeTone, string> = {
  live: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  stale: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  down: "border-rose-500/30 bg-rose-500/10 text-rose-300",
  preview: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  idle: "border-white/[0.08] bg-white/[0.02] text-zinc-400",
};
const DOT: Record<BadgeTone, string> = {
  live: "bg-emerald-400 pulse-dot",
  stale: "bg-amber-400",
  down: "bg-rose-400",
  preview: "bg-amber-400",
  idle: "bg-zinc-500",
};

export function Badge({ tone, children, title }: { tone: BadgeTone; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${BADGE[tone]}`}>
      <span className={`size-1.5 rounded-full ${DOT[tone]}`} />
      {children}
    </span>
  );
}

const feedTone = (f: FeedStatus | null | undefined): BadgeTone => (!f ? "idle" : f.ok ? "live" : f.lastOk ? "stale" : "down");

// ---------------------------------------------------------------- status bar

function StatusSegment({ tone, label, detail, title }: { tone: BadgeTone; label: string; detail?: string; title?: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap" title={title}>
      <span className={`size-1.5 rounded-full ${DOT[tone]}`} />
      <span className="font-medium text-zinc-200">{label}</span>
      {detail && <span className="num text-zinc-500">{detail}</span>}
    </span>
  );
}

function StatusBar({ net, jupFeed }: { net: NetworkStatus | null; jupFeed: FeedStatus | null }) {
  const rpcTone: BadgeTone = net == null ? "idle" : !net.ok ? "down" : net.provider === "alchemy" ? "live" : "stale";
  const jupTone = feedTone(jupFeed);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
      <StatusSegment
        tone={net == null ? "idle" : net.ok ? "live" : "down"}
        label="Solana Mainnet"
        detail={net?.ok ? `slot ${fmtNum(net.slot)}${net.tps != null ? ` · ${fmtNum(net.tps)} TPS` : ""}` : net ? "offline" : "connecting"}
      />
      <span className="text-zinc-700">·</span>
      <StatusSegment
        tone={rpcTone}
        label={net?.provider ? PROVIDER_LABEL[net.provider] : "Alchemy RPC"}
        detail={net?.ok && net.latencyMs != null ? `${net.latencyMs}ms` : undefined}
        title="Slot, TPS, balances, Jupiter Perps account decoding and simulateTransaction all go through this RPC"
      />
      <span className="text-zinc-700">·</span>
      <StatusSegment
        tone={jupTone}
        label={`Jupiter Perps ${jupTone === "live" ? "Live" : jupTone === "stale" ? "Stale" : jupTone === "down" ? "Down" : ""}`.trim()}
        detail={jupTone === "stale" && jupFeed?.lastOk ? `since ${new Date(jupFeed.lastOk).toLocaleTimeString()}` : undefined}
        title={jupFeed?.error}
      />
      <Link href="/markets" className="ml-auto inline-flex items-center gap-1 text-zinc-400 hover:text-white">
        Live markets <ArrowRight className="size-3.5" />
      </Link>
    </div>
  );
}

// ---------------------------------------------------------------- impact card

function ImpactRow({ label, before, after, afterTone }: { label: string; before: React.ReactNode; after: React.ReactNode; afterTone?: string }) {
  return (
    <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-3 border-t border-white/[0.06] py-2 first:border-t-0">
      <span className="text-[11px] text-zinc-400">{label}</span>
      <span className="num text-right text-[13px] text-zinc-300">{before}</span>
      <ArrowRight className="size-3.5 text-zinc-600" />
      <span className={`num min-w-[6.5rem] text-right text-[13px] font-semibold ${afterTone ?? "text-white"}`}>{after}</span>
    </div>
  );
}

function ImpactCard({
  position,
  mode,
  after,
  amount,
  quoting,
  buffer,
  walletUsdc,
}: {
  position: ShieldPosition;
  mode: RescueMode;
  after: RescueAfter | null;
  amount: number;
  quoting: boolean;
  buffer: number;
  walletUsdc: number | null;
}) {
  const required = mode === "topup" ? amount : 0;
  const short = walletUsdc != null && required > walletUsdc ? required - walletUsdc : 0;
  const pending = quoting ? <Loader2 className="ml-auto size-3.5 animate-spin text-zinc-500" /> : "—";
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0d12] p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="label">Before → After</span>
        {after ? (
          <Badge tone={after.source === "jupiter-quote" ? "live" : "preview"} title="Where the after-numbers come from">
            {SOURCE_LABEL[after.source]}
          </Badge>
        ) : (
          <Badge tone="idle">{quoting ? "Quoting" : "No quote"}</Badge>
        )}
      </div>
      <ImpactRow
        label="Liquidation price"
        before={<span className={distTone(position.distancePct, buffer)}>{fmtPrice(position.liquidationPrice)}</span>}
        after={after?.liquidationPriceAfter != null ? fmtPrice(after.liquidationPriceAfter) : pending}
        afterTone={distTone(after?.distancePct ?? null, buffer)}
      />
      <ImpactRow
        label={`Distance to liq · target ${fmtPct(buffer, 1)}`}
        before={<span className={distTone(position.distancePct, buffer)}>{position.distancePct != null ? fmtPct(position.distancePct, 2) : "n/a"}</span>}
        after={after?.distancePct != null ? fmtPct(after.distancePct, 2) : pending}
        afterTone={distTone(after?.distancePct ?? null, buffer)}
      />
      <ImpactRow label="Leverage" before={`${position.leverage.toFixed(2)}x`} after={after ? `${after.leverageAfter.toFixed(2)}x` : pending} />
      <ImpactRow label="Position size" before={fmtUsd(position.sizeUsd, { compact: true })} after={after ? fmtUsd(after.sizeUsdAfter, { compact: true }) : pending} />
      <ImpactRow label="Collateral" before={fmtUsd(position.collateralUsd, { compact: true })} after={after ? fmtUsd(after.collateralUsdAfter, { compact: true }) : pending} />
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2.5">
        <div>
          <div className="label text-[10px]">Exact USDC required</div>
          <div className={`num text-xl font-semibold ${required > 0 ? "text-amber-300" : "text-emerald-300"}`}>{fmtUsd(required)}</div>
        </div>
        <div className="num text-right text-[11px] text-zinc-500">
          {mode === "deleverage" ? (
            <>
              size cut −{fmtUsd(amount)} · collateral stays in
              <br />
              the cut realises its share of PnL
            </>
          ) : walletUsdc != null ? (
            <>
              wallet USDC {fmtUsd(walletUsdc)}
              <br />
              <span className={short > 0 ? "text-rose-300" : "text-emerald-300"}>{short > 0 ? `short by ${fmtUsd(short)}` : "enough to sign"}</span>
            </>
          ) : (
            "size unchanged"
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- console

export function ShieldConsole({ initialOwner, initialPosition }: { initialOwner: string | null; initialPosition: string | null }) {
  const { data, walletAddress, setWalletAddress, symbol, input } = useTerminal();
  const session = useWalletSession();
  const net = useNetworkStatus();

  const [bufferMode, setBufferMode] = useState<"fixed" | "vol">("fixed");
  const [positions, setPositions] = useState<ShieldPosition[] | null>(null);
  const [lookupFor, setLookupFor] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<RescueMode>("topup");
  const [amountDraft, setAmountDraft] = useState("");
  const [quoteState, setQuoteState] = useState<{ key: string; value: RescueAfter | null } | null>(null);
  const [built, setBuilt] = useState<BuiltRescue | null>(null);
  const [simulation, setSimulation] = useState<SimResult | null>(null);
  const [busy, setBusy] = useState<null | "build" | "simulate" | "sign">(null);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sample, setSample] = useState<string | null>(null);
  const [walletUsdc, setWalletUsdc] = useState<number | null>(null);
  const origin = useOrigin();
  const now = useNow(5_000);

  // 15% fixed, or 2.5σ of a 3-day move from the market's 30-day realized volatility.
  const position = positions?.find((p) => p.pubkey === selected) ?? null;
  const volMarket = data?.markets.find((m) => m.symbol === (position?.asset ?? "SOL"));
  const volBuffer = volMarket ? Math.min(0.9, Math.max(0.15, 2.5 * volMarket.annualVol * Math.sqrt(72 / 8760))) : 0.15;
  const buffer = bufferMode === "vol" ? volBuffer : 0.15;

  const wallet = walletAddress.trim();
  const walletValid = isBase58Address(wallet);
  const isSample = sample != null && sample === wallet;
  const looked = positions != null && lookupFor === wallet;

  const suggested = position ? (mode === "topup" ? position.suggestedTopUp : (position.suggestedCutUsd ?? 0)) : 0;
  const amount = amountDraft === "" ? suggested : Number(amountDraft);
  const minAmount = mode === "topup" ? MIN_TOPUP_USDC : MIN_CUT_USD;
  const unreachable = !!position && mode === "deleverage" && position.suggestedCutUsd == null && amountDraft === "";

  // ---- Position lookups: handlers and timers queue a request; one effect serves it. ----
  // Entry point: an Emergency Rescue link (/?owner=…&position=…) loads that wallet straight away.
  const [request, setRequest] = useState<LookupRequest | null>(() =>
    initialOwner && isBase58Address(initialOwner) ? { owner: initialOwner, buffer: 0.15, n: 1 } : null,
  );
  const [served, setServed] = useState(0);
  const lookingUp = request != null && !request.silent && served !== request.n;
  const anyBusy = busy != null || lookingUp;
  const lookup = useCallback(
    (r: Omit<LookupRequest, "n" | "buffer">) => setRequest((prev) => ({ ...r, buffer, n: (prev?.n ?? 0) + 1 })),
    [buffer],
  );

  useEffect(() => {
    if (!request) return;
    let alive = true;
    (async () => {
      try {
        const url = request.sampleWallet
          ? `/api/jupiter/sample?buffer=${request.buffer}`
          : `/api/jupiter/positions?owner=${request.owner}&buffer=${request.buffer}`;
        const res = await fetch(url);
        const json = (await res.json()) as {
          owner?: string;
          positions?: ShieldPosition[];
          usdcBalance?: number | null;
          sample?: boolean;
          error?: string;
        };
        if (!res.ok || !json.positions) throw new Error(json.error ?? "Lookup failed");
        if (!alive) return;
        const who = json.owner ?? request.owner;
        setPositions(json.positions);
        setLookupFor(who);
        setCheckedAt(Date.now());
        setRefreshFailed(false);
        if (request.silent) return;
        setError(null);
        setWalletAddress(who);
        setSample(json.sample ? who : null);
        const pick =
          json.positions.find((p) => p.pubkey === initialPosition) ??
          [...json.positions].sort((a, b) => (a.distancePct ?? 1) - (b.distancePct ?? 1))[0];
        setSelected(pick?.pubkey ?? null);
        setAmountDraft("");
        if (request.sampleWallet) setWalletUsdc(json.usdcBalance ?? null);
        else {
          const w = await fetch(`/api/wallet?address=${who}`)
            .then((r) => (r.ok ? (r.json() as Promise<{ usdc: number }>) : null))
            .catch(() => null);
          if (alive) setWalletUsdc(w ? w.usdc : null);
        }
      } catch (e) {
        if (!alive) return;
        if (request.silent) setRefreshFailed(true);
        else {
          setPositions(null);
          setError(e instanceof Error ? e.message : "Lookup failed");
        }
      } finally {
        if (alive) setServed(request.n);
      }
    })();
    return () => {
      alive = false;
    };
  }, [request, setWalletAddress, initialPosition]);

  // First visit: the wallet saved in this browser, else a live sample position, so the page never opens empty.
  // `origin` turns non-empty on the first client render after hydration, when stored values are readable.
  const [booted, setBooted] = useState(false);
  if (!booted && origin) {
    setBooted(true);
    if (!request) {
      if (walletValid) lookup({ owner: wallet });
      else if (!session.address) lookup({ owner: "", sampleWallet: true });
    }
  }

  // The signed-in wallet is looked up automatically, once per address.
  const [autoLooked, setAutoLooked] = useState<string | null>(null);
  const verified = session.verifiedAddress;
  if (verified && verified === wallet && autoLooked !== verified && lookupFor !== verified && !lookingUp) {
    setAutoLooked(verified);
    lookup({ owner: verified });
  }

  // Re-size suggestions when the buffer target changes.
  const [sizedFor, setSizedFor] = useState(buffer);
  if (sizedFor !== buffer) {
    setSizedFor(buffer);
    if (lookupFor && lookupFor === wallet) lookup({ owner: lookupFor, silent: true });
  }

  // Keep positions live: silent refresh every 30 s; failures mark them Stale but keep the last values.
  useEffect(() => {
    if (!lookupFor || lookupFor !== wallet) return;
    const id = setInterval(() => lookup({ owner: lookupFor, silent: true }), REFRESH_MS);
    return () => clearInterval(id);
  }, [lookupFor, wallet, lookup]);

  // A built transaction goes stale when any input changes.
  const inputsKey = `${selected}|${amountDraft}|${buffer}|${wallet}|${mode}`;
  const [builtFor, setBuiltFor] = useState(inputsKey);
  if (builtFor !== inputsKey) {
    setBuiltFor(inputsKey);
    setBuilt(null);
    setSimulation(null);
    setSignature(null);
  }

  // Exact post-rescue numbers (debounced): Jupiter's quote for a top-up; Jupiter's fees + calibrated estimate for a cut.
  const usingSuggested = amountDraft === "";
  const positionKey = position?.pubkey ?? null;
  const quoteKey = positionKey && lookupFor && amount >= minAmount ? `${lookupFor}|${positionKey}|${mode}|${amount}|${buffer}` : null;
  const quote = quoteKey && quoteState?.key === quoteKey ? quoteState.value : null;
  const quoting = quoteKey != null && quoteState?.key !== quoteKey;
  useEffect(() => {
    if (!quoteKey || !positionKey || !lookupFor) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      let value: RescueAfter | null = null;
      try {
        const res = await fetch(`/api/jupiter/positions?owner=${lookupFor}&buffer=${buffer}&position=${positionKey}&mode=${mode}&amount=${amount}`, {
          signal: ctrl.signal,
        });
        value = ((await res.json()) as { quote?: RescueAfter | null }).quote ?? null;
      } catch {
        /* advisory: the estimate still shows */
      }
      if (!ctrl.signal.aborted) setQuoteState({ key: quoteKey, value });
    }, 600);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [quoteKey, positionKey, lookupFor, buffer, mode, amount]);

  const estimate = position && usingSuggested ? (mode === "topup" ? position.topUpAfter : position.deleverageAfter) : null;
  const after = built?.after ?? quote ?? estimate;

  // Action / Blink for this position (live math in the card), or for the Pre-Trade Calculator trade when none is loaded.
  const actionUrl = !origin
    ? ""
    : looked && lookupFor
      ? rescueActionUrl(origin, lookupFor, positionKey, buffer)
      : `${origin}/api/actions/hedge?${new URLSearchParams({ market: symbol, side: input.direction, buffer: String(buffer) }).toString()}`;

  async function build(account: string): Promise<BuiltRescue> {
    const q = new URLSearchParams({ buffer: String(+buffer.toFixed(4)), mode });
    if (position) {
      q.set("market", position.asset);
      q.set("side", position.side.toUpperCase());
      q.set("position", position.pubkey);
      q.set("amount", usingSuggested ? "auto" : String(amount));
    } else {
      q.set("market", symbol);
      q.set("side", input.direction);
      q.set("amount", "0");
      q.set("preview", "1"); // simulate-only memo preview; never sent to the wallet
    }
    const res = await fetch(`/api/actions/hedge?${q.toString()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account }),
    });
    const json = (await res.json()) as BuiltRescue & { message: string };
    if (!res.ok) throw new Error(json.message ?? "Build failed");
    return json;
  }

  async function run(kind: NonNullable<typeof busy>, fn: () => Promise<void>) {
    setError(null);
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : `${kind} failed`);
    } finally {
      setBusy(null);
    }
  }

  async function simulateTx(transaction: string): Promise<SimResult> {
    const res = await fetch("/api/tx/simulate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transaction }),
    });
    const json = (await res.json()) as SimResult & { error?: string };
    if (!res.ok) throw new Error(json.error ?? "Simulation failed");
    return json;
  }

  // One click: build the real Jupiter request (fresh Alchemy blockhash), then simulate it on Alchemy.
  const onBuildAndSimulate = () =>
    run("build", async () => {
      const tx = await build(wallet);
      setBuilt(tx);
      setSimulation(null);
      setBusy("simulate");
      setSimulation(await simulateTx(tx.transaction));
    });
  const onSign = () =>
    run("sign", async () => {
      if (!position) throw new Error("A Simulation Preview moves no funds, so there is nothing to sign. Load a wallet with an open position.");
      if (!session.address) {
        session.connect();
        throw new Error("Connect your wallet first, then sign.");
      }
      if (session.address !== wallet) {
        throw new Error(
          isSample
            ? "This is a sample wallet: you can simulate, but only its owner can sign. Use your own wallet to execute."
            : "The address above is not your connected wallet. Press “Use my wallet”, then sign.",
        );
      }
      const tx = built ?? (await build(wallet));
      setBuilt(tx);
      setSignature(await session.signAndSend(tx.transaction));
    });
  const onUseConnected = () => {
    if (!session.address) return session.connect();
    setWalletAddress(session.address);
    setSample(null);
    lookup({ owner: session.address });
  };

  async function copyBlink() {
    try {
      await navigator.clipboard.writeText(blinkUrl(actionUrl));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Clipboard unavailable: copy the link manually.");
    }
  }

  const dataTone: BadgeTone = !looked ? "idle" : refreshFailed || (checkedAt != null && now - checkedAt > STALE_MS) ? "stale" : "live";
  const canBuild = walletValid && !anyBusy && (!position || (!unreachable && amount >= minAmount));

  return (
    <div className="space-y-6">
      {/* Live status bar + wallet */}
      <section className="card p-4">
        <StatusBar net={net} jupFeed={data?.feeds.jupiterPerps ?? null} />
        <div className="mt-3 flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
          <input
            value={walletAddress}
            onChange={(e) => setWalletAddress(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && walletValid && lookup({ owner: wallet })}
            placeholder="Wallet address (Jupiter Perps position owner)"
            spellCheck={false}
            className="field num min-w-0 flex-1 py-2 text-xs"
            aria-label="Wallet address"
          />
          <button onClick={() => lookup({ owner: wallet })} disabled={!walletValid || anyBusy} className="btn-ghost text-xs">
            {lookingUp ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
            Find positions
          </button>
          <button
            onClick={() => lookup({ owner: "", sampleWallet: true })}
            disabled={anyBusy}
            title="Loads a public mainnet wallet with an open Jupiter Perps position so you can build and simulate both rescues"
            className="btn-ghost text-xs"
          >
            <FlaskConical className="size-3.5" /> Load Sample Mainnet Position
          </button>
          <button onClick={onUseConnected} disabled={anyBusy} className="btn-primary px-3 py-1.5 text-xs">
            <Wallet className="size-3.5" /> {session.address ? "Use my wallet" : "Connect wallet"}
          </button>
        </div>
      </section>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-3xl">
          <h1 className="font-heading text-2xl font-medium text-white sm:text-3xl">Autonomous Liquidation Shield</h1>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">
            Reads your Jupiter Perps position from Solana, then rescues it to a safe buffer in one signature: top up the exact USDC, or auto-deleverage
            with no new money. Every rescue is a real Jupiter request you can simulate on Alchemy first, sign in your wallet, or share as a Blink.
          </p>
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#0b0d12] p-1 text-[11px]">
          {(
            [
              ["fixed", "15% buffer"],
              ["vol", `Vol-adjusted ${fmtPct(volBuffer, 0)}`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setBufferMode(k)}
              title={k === "vol" ? "2.5σ of a 3-day move, from 30-day realized volatility" : undefined}
              className={`rounded-md px-2.5 py-1 font-medium ${bufferMode === k ? "bg-white text-black" : "text-zinc-400 hover:text-white"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-8">
          {/* Positions */}
          <section className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-white">Positions</h2>
              <div className="flex flex-wrap items-center gap-2">
                {looked && (
                  <Badge tone={dataTone} title={checkedAt ? `Read from chain at ${new Date(checkedAt).toLocaleTimeString()}` : undefined}>
                    {dataTone === "live" ? "Live" : "Stale"}
                    {checkedAt && <span className="num font-normal normal-case">{new Date(checkedAt).toLocaleTimeString()}</span>}
                  </Badge>
                )}
                {looked && positions!.length === 0 && <Badge tone="preview">Simulation Preview</Badge>}
                {isSample && <Badge tone="preview">Sample wallet · simulate only</Badge>}
              </div>
            </div>
            {!looked && (
              <p className="mt-3 text-sm text-zinc-400">
                {lookingUp ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="size-3.5 animate-spin" /> Reading a live Jupiter Perps position from Solana…
                  </span>
                ) : (
                  <>
                    Connect your wallet, paste any owner address, or press <span className="text-white">Load Sample Mainnet Position</span> to try both
                    rescues on a real open position.
                  </>
                )}
              </p>
            )}
            {isSample && (
              <div className="mt-3 rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2.5 text-[11px] leading-relaxed text-zinc-300">
                <p>
                  <span className="font-semibold text-white">Live sample position</span> from a public mainnet wallet (not yours, not affiliated with
                  PerpPulse), read from Solana right now. Try it in three clicks:
                </p>
                <ol className="mt-1.5 grid gap-1 sm:grid-cols-3">
                  {["Pick a rescue: Add Collateral or Auto-Deleverage", "Build & simulate the real Jupiter request on Alchemy", "Copy the Blink, or arm the Watchdog"].map((t, i) => (
                    <li key={t} className="flex items-start gap-1.5">
                      <span className="num grid size-4 shrink-0 place-items-center rounded border border-violet-400/40 text-[9px] text-violet-200">{i + 1}</span>
                      {t}
                    </li>
                  ))}
                </ol>
                <p className="mt-1.5 text-zinc-500">Only the owner can sign. Connect your own wallet to protect your position.</p>
              </div>
            )}
            {looked && positions!.length === 0 && (
              <p className="mt-3 text-sm text-zinc-400">
                No open Jupiter Perps position for this wallet. Building gives a <span className="text-amber-300">Simulation Preview</span> (a memo,
                no funds moved) for the {symbol}-PERP {input.direction.toLowerCase()} from the Pre-Trade Calculator.
              </p>
            )}
            {looked && positions!.length > 0 && (
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {positions!.map((p) => (
                  <button
                    key={p.pubkey}
                    onClick={() => {
                      setSelected(p.pubkey);
                      setAmountDraft("");
                    }}
                    aria-pressed={selected === p.pubkey}
                    className={`rounded-lg border p-3 text-left text-[11px] transition-colors ${selected === p.pubkey ? "border-violet-500/60 bg-[#171b24]" : "border-white/[0.08] hover:border-white/[0.14]"}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">
                        <span className={p.side === "long" ? "text-emerald-400" : "text-rose-400"}>{p.side.toUpperCase()}</span> {p.asset}-PERP{" "}
                        <span className="num text-zinc-500">{p.leverage.toFixed(1)}x</span>
                      </span>
                      <span className={`num font-semibold ${distTone(p.distancePct, buffer)}`}>
                        {p.distancePct != null ? `${fmtPct(p.distancePct, 2)} to liq` : "liq n/a"}
                      </span>
                    </div>
                    <div className="num mt-1.5 flex flex-wrap justify-between gap-x-3 text-zinc-500">
                      <span>size {fmtUsd(p.sizeUsd, { compact: true })}</span>
                      <span>
                        coll {fmtUsd(p.collateralUsd, { compact: true })} {p.collateralToken}
                      </span>
                      <span>liq {fmtPrice(p.liquidationPrice)}</span>
                      <span>mark {fmtPrice(p.mark)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Rescue execution */}
          <section className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-white">
                <ShieldCheck className="size-4 text-violet-400" /> Rescue engine
              </h2>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#0b0d12] p-1 text-xs" role="tablist">
                {(
                  [
                    ["topup", "Add Collateral", PlusCircle],
                    ["deleverage", "Auto-Deleverage", Scissors],
                  ] as const
                ).map(([k, label, Icon]) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={mode === k}
                    onClick={() => {
                      setMode(k);
                      setAmountDraft("");
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${mode === k ? "bg-white text-black" : "text-zinc-400 hover:text-white"}`}
                  >
                    <Icon className="size-3.5" /> {label}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              {mode === "topup" ? (
                <>
                  <span className="num text-zinc-300">createIncreasePositionMarketRequest</span> with sizeUsdDelta = 0: your USDC goes in as
                  collateral, size stays the same, liquidation moves away.
                </>
              ) : (
                <>
                  <span className="num text-zinc-300">createDecreasePositionMarketRequest</span> with collateralUsdDelta = 0: size is trimmed and the
                  collateral stays in the position, so leverage falls. No new USDC.
                </>
              )}
            </p>

            {position ? (
              <div className="mt-4 grid gap-4 lg:grid-cols-5">
                <div className="space-y-3 lg:col-span-2">
                  <label className="block">
                    <span className="label text-[10px]">{mode === "topup" ? `Add collateral · USDC (min ${MIN_TOPUP_USDC})` : `Cut size · USD (min ${MIN_CUT_USD})`}</span>
                    <div className="relative mt-1">
                      <span className="num pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500">{mode === "topup" ? "$" : "−$"}</span>
                      <input
                        type="number"
                        min={minAmount}
                        value={amountDraft === "" ? (suggested ? String(suggested) : "") : amountDraft}
                        placeholder={unreachable ? "equity too thin" : suggested ? undefined : "already safe"}
                        onChange={(e) => setAmountDraft(e.target.value)}
                        className={`field num py-2 text-sm ${mode === "topup" ? "pl-7" : "pl-9"}`}
                      />
                    </div>
                    <span className="mt-1 block text-[11px] text-zinc-500">
                      {unreachable
                        ? `Trimming alone cannot reach ${fmtPct(buffer, 0)}: realised losses eat the collateral. Use Add Collateral.`
                        : suggested > 0
                          ? `Suggested ${mode === "topup" ? fmtUsd(suggested) : `−${fmtUsd(suggested)} (${fmtPct(suggested / position.sizeUsd, 0)} of size)`} restores a ${fmtPct(buffer, 1)} buffer`
                          : `Already ≥ ${fmtPct(buffer, 1)} from liquidation`}
                    </span>
                  </label>
                  {mode === "deleverage" && (
                    <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11px] leading-relaxed text-zinc-300">
                      Jupiter does not quote a cut that keeps the collateral, so liquidation-after is PerpPulse&apos;s estimate, calibrated to Jupiter&apos;s
                      current liquidation price and priced with Jupiter&apos;s quoted fees. Keepers fill at the oracle price within a ±5% guard.
                    </p>
                  )}
                </div>
                <div className="lg:col-span-3">
                  <ImpactCard
                    position={position}
                    mode={mode}
                    after={after}
                    amount={unreachable ? 0 : Math.max(minAmount, amount || 0)}
                    quoting={quoting}
                    buffer={buffer}
                    walletUsdc={walletUsdc}
                  />
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-white/[0.1] p-5 text-center text-sm text-zinc-500">
                {looked ? "No position to rescue: you can still build a no-funds Simulation Preview." : "Load a position to see the before → after impact."}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button onClick={onBuildAndSimulate} disabled={!canBuild} className="btn-primary px-3 py-1.5 text-xs">
                {busy === "build" || busy === "simulate" ? <Loader2 className="size-3.5 animate-spin" /> : <FlaskConical className="size-3.5" />}
                {busy === "build"
                  ? "Building…"
                  : busy === "simulate"
                    ? "Simulating on Alchemy…"
                    : !position
                      ? "Build & simulate preview"
                      : mode === "topup"
                        ? `Build & simulate Top-Up (${fmtUsd(Math.max(MIN_TOPUP_USDC, amount || 0))})`
                        : `Build & simulate Deleverage (−${fmtUsd(Math.max(MIN_CUT_USD, amount || 0), { compact: true })})`}
              </button>
              <button
                onClick={onSign}
                disabled={!walletValid || anyBusy || !position || unreachable}
                title={!position ? "Simulation Preview is simulate-only: nothing is sent to your wallet" : undefined}
                className="btn-ghost text-xs"
              >
                {busy === "sign" ? <Loader2 className="size-3.5 animate-spin" /> : <PenLine className="size-3.5" />}
                {session.address ? `Sign with ${session.walletName ?? "wallet"}` : "Connect wallet to sign"}
              </button>
              <button onClick={copyBlink} disabled={!actionUrl} className="btn-ghost text-xs">
                {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy Blink URL"}
              </button>
              {actionUrl && (
                <a href={actionUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-white">
                  Action JSON <ExternalLink className="size-3" />
                </a>
              )}
            </div>
            {!walletValid && <p className="mt-2 text-[11px] text-zinc-500">Connect your wallet, paste an address, or load the sample position.</p>}
            {error && <p className="mt-2 text-xs text-rose-300">{error}</p>}

            {built && (
              <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#0b0d12] p-3 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={built.mode === "jupiter" ? "live" : "preview"}>
                      {built.mode === "jupiter" ? (built.rescue === "topup" ? "Jupiter add-collateral request" : "Jupiter decrease request") : "Simulation Preview"}
                    </Badge>
                    <span className="text-zinc-500">unsigned v0 · {built.provider} blockhash</span>
                  </span>
                  <span className="num text-zinc-500">{built.blockhash.slice(0, 10)}…</span>
                </div>
                <p className="mt-2 text-zinc-200">{built.message}</p>
                <ol className="mt-2 list-decimal space-y-0.5 pl-4 text-zinc-300">
                  {built.instructions.map((i) => (
                    <li key={i} className="num break-all">
                      {i}
                    </li>
                  ))}
                </ol>
                {simulation && (
                  <div className={`mt-3 rounded-lg border p-2 ${simulation.ok ? "border-emerald-500/30 bg-emerald-500/5" : "border-rose-500/30 bg-rose-500/5"}`}>
                    <div className={`font-semibold ${simulation.ok ? "text-emerald-300" : "text-rose-300"}`}>
                      {simulation.ok ? "Simulation succeeded" : `Simulation failed: ${simulation.err}`}
                      {simulation.unitsConsumed != null && (
                        <span className="num ml-2 font-normal text-zinc-500">
                          {simulation.unitsConsumed.toLocaleString()} CU · {simulation.provider}
                        </span>
                      )}
                    </div>
                    {!simulation.ok && /insufficient|"Custom":1\b|0x1\b/i.test(`${simulation.err} ${simulation.logs.join(" ")}`) && (
                      <p className="mt-1 text-zinc-400">The wallet lacks the SOL or USDC this transaction needs.</p>
                    )}
                    <details className="mt-1">
                      <summary className="cursor-pointer text-zinc-500">Program logs ({simulation.logs.length})</summary>
                      <pre className="num mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[10px] text-zinc-400">{simulation.logs.join("\n")}</pre>
                    </details>
                  </div>
                )}
              </div>
            )}
            {signature && (
              <p className="mt-3 text-xs text-emerald-300">
                Submitted:{" "}
                <a className="num underline" href={`https://solscan.io/tx/${signature}`} target="_blank" rel="noreferrer">
                  {signature.slice(0, 16)}…
                </a>{" "}
                <span className="text-zinc-500">Jupiter&apos;s keepers execute the request; positions refresh every 30 s.</span>
              </p>
            )}
          </section>

          <WatchdogCard positions={looked ? positions! : null} owner={looked ? lookupFor : null} selected={selected} buffer={buffer} origin={origin} checkedAt={checkedAt} />
        </div>

        {/* Side rail */}
        <aside className="space-y-6 xl:col-span-4">
          <section className="card p-5">
            <h2 className="text-[15px] font-semibold text-white">Execution Blink</h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              The same rescue as a Solana Action (spec v2.4). The card shows live rescue math, with two buttons:{" "}
              <span className="text-white">Top Up {fmtPct(buffer, 0)} Buffer</span> and <span className="text-white">Deleverage to Safe Cap</span>.
              Signing returns a base64 transaction with a fresh Alchemy blockhash.
            </p>
            <div className="num mt-3 break-all rounded-lg border border-white/[0.08] bg-[#0b0d12] p-2.5 text-[10px] text-zinc-400">
              {actionUrl ? actionUrl.replace(/^https?:\/\//, "") : "…"}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={copyBlink} disabled={!actionUrl} className="btn-ghost text-xs">
                {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />} Copy Blink
              </button>
              {actionUrl && (
                <a href={blinkUrl(actionUrl)} target="_blank" rel="noreferrer" className="btn-ghost text-xs">
                  Open on dial.to <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-zinc-500">
              Headers: Access-Control-Allow-Origin *, X-Action-Version 2.4, X-Blockchain-Ids solana mainnet. Discovery via /actions.json.
            </p>
          </section>
          <section className="card p-5 text-xs leading-relaxed text-zinc-400">
            <h2 className="text-[15px] font-semibold text-white">Which rescue?</h2>
            <ul className="mt-2 space-y-2">
              <li>
                <span className="font-medium text-white">Add Collateral</span>: keeps your full size and upside. Needs USDC in the wallet.
              </li>
              <li>
                <span className="font-medium text-white">Auto-Deleverage</span>: no new money. Trims size so the collateral already posted covers a{" "}
                {fmtPct(buffer, 0)} move. A losing position realises that slice of the loss.
              </li>
              <li>
                Both land on the same liquidation price for the same buffer: what matters is collateral ÷ size.
              </li>
            </ul>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link href="/risk" className="inline-flex items-center gap-1 font-medium text-zinc-300 hover:text-white">
                Pre-Trade Calculator <ArrowRight className="size-3.5" />
              </Link>
              <Link href="/predictions" className="inline-flex items-center gap-1 font-medium text-zinc-300 hover:text-white">
                pm-AMM Hedge <ArrowRight className="size-3.5" />
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
