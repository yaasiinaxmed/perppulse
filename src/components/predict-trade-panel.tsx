"use client";

import { ArrowRightLeft, Check, Copy, ExternalLink, FlaskConical, Loader2, PenLine, Wallet } from "lucide-react";
import { useState } from "react";
import { useOrigin } from "@/lib/client-hooks";
import type { Outcome } from "@/lib/pm-amm";
import type { PredictionView } from "@/lib/types";
import { isBase58Address } from "@/lib/wallet-client";
import { useTerminal } from "./terminal-context";
import { useWalletSession } from "./wallet-session";

interface SwapQuote {
  sharesOut: number;
  avgPrice: number;
  startPrice: number;
  endPrice: number;
  feeUsd: number;
  slippagePct: number;
}
interface BuiltSwap {
  transaction: string;
  instructions: string[];
  provider: string;
  message: string;
  quote: SwapQuote;
  minSharesOut: number;
  usdcBalance: number | null;
}
interface SimResult {
  ok: boolean;
  err: string | null;
  logs: string[];
  unitsConsumed: number | null;
  provider: string;
}

const PRESETS = [1, 5, 10, 25];

/**
 * Real execution on PREDICT's pm-AMM: builds a `swap` (USDC → YES/NO) for the user's wallet,
 * simulates it on Alchemy, and signs with Phantom / Solflare. Also exposes the same trade as a Blink.
 */
export function PredictTradePanel({ v, side, setSide }: { v: PredictionView; side: Outcome; setSide: (s: Outcome) => void }) {
  const { walletAddress, setWalletAddress } = useTerminal();
  const session = useWalletSession();
  const [amount, setAmount] = useState("5");
  const [slippage, setSlippage] = useState(1);
  const [built, setBuilt] = useState<BuiltSwap | null>(null);
  const [sim, setSim] = useState<SimResult | null>(null);
  const [busy, setBusy] = useState<null | "build" | "simulate" | "sign">(null);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const origin = useOrigin();

  // Any input change invalidates the built transaction.
  const inputsKey = `${side}|${amount}|${slippage}|${walletAddress}|${v.id}`;
  const [builtFor, setBuiltFor] = useState(inputsKey);
  if (builtFor !== inputsKey) {
    setBuiltFor(inputsKey);
    setBuilt(null);
    setSim(null);
  }

  const market = v.pool?.marketPda ?? null;
  const amt = Number(amount);
  const validAmount = Number.isFinite(amt) && amt >= 1;
  const wallet = walletAddress.trim();
  const blinkUrl = market
    ? `https://dial.to/?action=${encodeURIComponent(`solana-action:${origin}/api/actions/predict?market=${market}`)}`
    : "";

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

  async function build(account: string): Promise<BuiltSwap> {
    const res = await fetch("/api/predict/swap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ account, market, side, amount: amt, slippageBps: Math.round(slippage * 100) }),
    });
    const json = (await res.json()) as BuiltSwap & { error?: string };
    if (!res.ok) throw new Error(json.error ?? "Build failed");
    return json;
  }

  const onBuild = () => run("build", async () => setBuilt(await build(wallet)));
  const onSimulate = () =>
    run("simulate", async () => {
      const tx = built ?? (await build(wallet));
      setBuilt(tx);
      const res = await fetch("/api/tx/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: tx.transaction }) });
      const json = (await res.json()) as SimResult & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Simulation failed");
      setSim(json);
    });
  const onSign = () =>
    run("sign", async () => {
      if (!session.address) {
        session.connect();
        throw new Error("Connect your wallet from the header first, then sign.");
      }
      if (session.address !== wallet) {
        setWalletAddress(session.address);
        throw new Error("Switched to your connected wallet. Press Sign again.");
      }
      const tx = built ?? (await build(wallet));
      setBuilt(tx);
      setSignature(await session.signAndSend(tx.transaction));
    });

  async function copyBlink() {
    try {
      await navigator.clipboard.writeText(blinkUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Clipboard unavailable: copy the link manually.");
    }
  }

  if (!market) {
    return (
      <section className="card p-5">
        <h4 className="flex items-center gap-2 text-[15px] font-semibold">
          <ArrowRightLeft className="size-4 text-brand" /> Trade on PREDICT pm-AMM
        </h4>
        <p className="mt-2 text-sm text-muted">
          This market has no liquidity yet, so there is nothing to swap against. Once an LP funds the pool, you can buy YES or NO here
          with one signature.
        </p>
      </section>
    );
  }

  const q = built?.quote;
  const lowBalance = built?.usdcBalance != null && built.usdcBalance < amt;

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-2 text-[15px] font-semibold">
            <ArrowRightLeft className="size-4 text-brand" /> Trade on PREDICT pm-AMM
          </h4>
          <p className="mt-0.5 text-xs text-muted">
            Real on-chain swap on PREDICT&apos;s program (USDC → {side}). You sign it; PerpPulse never holds funds.
          </p>
        </div>
        <span className="rounded-full border border-pos/30 bg-pos/10 px-2 py-0.5 text-[10px] font-semibold text-pos">MAINNET · EXECUTABLE</span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <span className="label text-[10px]">Side</span>
          <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg border border-edge p-1">
            {(["YES", "NO"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSide(s)}
                aria-pressed={side === s}
                className={`rounded-md py-1.5 text-sm font-semibold ${side === s ? (s === "YES" ? "bg-pos/15 text-pos" : "bg-neg/15 text-neg") : "text-muted hover:text-ink"}`}
              >
                Buy {s}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="label text-[10px]">Amount (USDC, min 1)</span>
          <div className="relative mt-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint">$</span>
            <input className="field num pl-7" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          </div>
          <div className="mt-1.5 flex gap-1">
            {PRESETS.map((p) => (
              <button key={p} onClick={() => setAmount(String(p))} className={`num rounded-md border px-2 py-0.5 text-[11px] ${amt === p ? "border-brand/60 text-ink" : "border-edge text-muted hover:text-ink"}`}>
                ${p}
              </button>
            ))}
          </div>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          className="field num flex-1 text-xs"
          placeholder="Your wallet address"
          value={walletAddress}
          onChange={(e) => setWalletAddress(e.target.value.trim())}
          spellCheck={false}
        />
        {session.address ? (
          session.address !== wallet && (
            <button onClick={() => setWalletAddress(session.address!)} className="btn-ghost">
              <Wallet className="size-3.5" /> Use my wallet
            </button>
          )
        ) : (
          <button onClick={session.connect} className="btn-ghost">
            <Wallet className="size-3.5" /> Connect wallet
          </button>
        )}
        <label className="flex items-center gap-1.5 text-[11px] text-muted">
          Max slippage
          <select value={slippage} onChange={(e) => setSlippage(Number(e.target.value))} className="field w-auto px-2 py-1 text-[11px]">
            {[0.5, 1, 2, 5].map((s) => (
              <option key={s} value={s}>
                {s}%
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={onBuild} disabled={!isBase58Address(wallet) || !validAmount || busy != null} className="btn-ghost">
          {busy === "build" ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRightLeft className="size-3.5" />} Quote &amp; build
        </button>
        <button onClick={onSimulate} disabled={!isBase58Address(wallet) || !validAmount || busy != null} className="btn-ghost">
          {busy === "simulate" ? <Loader2 className="size-3.5 animate-spin" /> : <FlaskConical className="size-3.5" />} Simulate on Alchemy
        </button>
        <button onClick={onSign} disabled={!validAmount || busy != null} className="btn-primary px-3 py-1.5 text-xs font-semibold">
          {busy === "sign" ? <Loader2 className="size-3.5 animate-spin" /> : <PenLine className="size-3.5" />}{" "}
          {session.address ? `Sign swap with ${session.walletName ?? "wallet"}` : "Connect wallet to sign"}
        </button>
        <button onClick={copyBlink} className="btn-ghost">
          {copied ? <Check className="size-3.5 text-pos" /> : <Copy className="size-3.5" />} Copy Blink
        </button>
      </div>
      {!isBase58Address(wallet) && <p className="mt-2 text-[11px] text-faint">Connect your wallet in the header (or paste an address to quote and simulate).</p>}

      {q && built && (
        <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg border border-edge bg-white/[0.02] p-3 text-xs sm:grid-cols-4">
          <div>
            <div className="label text-[10px]">You get</div>
            <div className="num mt-0.5 font-semibold">{q.sharesOut.toFixed(4)} {side}</div>
            <div className="num text-[10px] text-faint">min {built.minSharesOut.toFixed(4)}</div>
          </div>
          <div>
            <div className="label text-[10px]">Avg price</div>
            <div className="num mt-0.5 font-semibold">{(q.avgPrice * 100).toFixed(2)}¢</div>
            <div className="num text-[10px] text-faint">slippage {(q.slippagePct * 100).toFixed(1)}%</div>
          </div>
          <div>
            <div className="label text-[10px]">{side} price</div>
            <div className="num mt-0.5 font-semibold">
              {(q.startPrice * 100).toFixed(1)}% → {(q.endPrice * 100).toFixed(1)}%
            </div>
          </div>
          <div>
            <div className="label text-[10px]">Fee (2%)</div>
            <div className="num mt-0.5 font-semibold">${q.feeUsd.toFixed(2)}</div>
            <div className={`num text-[10px] ${lowBalance ? "text-neg" : "text-faint"}`}>
              USDC bal {built.usdcBalance == null ? "none" : built.usdcBalance.toLocaleString("en-US", { maximumFractionDigits: 2 })}
            </div>
          </div>
        </div>
      )}
      {built && (
        <ol className="mt-3 space-y-0.5 text-[11px] text-muted">
          {built.instructions.map((i, k) => (
            <li key={k} className="num">
              {k + 1}. {i}
            </li>
          ))}
        </ol>
      )}
      {sim && (
        <div className={`mt-3 rounded-lg border p-3 text-xs ${sim.ok ? "border-pos/30 bg-pos/5" : "border-neg/30 bg-neg/5"}`}>
          <p className={`font-semibold ${sim.ok ? "text-pos" : "text-neg"}`}>
            {sim.ok ? "Simulation OK" : "Simulation failed"} on {sim.provider} · {sim.unitsConsumed?.toLocaleString() ?? "?"} CU
          </p>
          {!sim.ok && <p className="num mt-1 break-all text-neg/90">{sim.err}</p>}
          {!sim.ok && lowBalance && <p className="mt-1 text-neg/90">Not enough USDC in this wallet for the swap.</p>}
          <details className="mt-1">
            <summary className="cursor-pointer text-faint">Program logs</summary>
            <pre className="num mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[10px] text-muted">{sim.logs.join("\n")}</pre>
          </details>
        </div>
      )}
      {signature && (
        <a
          href={`https://solscan.io/tx/${signature}`}
          target="_blank"
          rel="noreferrer"
          className="mt-3 flex items-center gap-1.5 rounded-lg border border-pos/30 bg-pos/5 p-3 text-xs font-medium text-pos"
        >
          <Check className="size-3.5" /> Swap sent: {signature.slice(0, 10)}…{signature.slice(-6)} <ExternalLink className="size-3" />
        </a>
      )}
      {error && <p className="mt-3 text-xs text-neg">{error}</p>}
    </section>
  );
}
