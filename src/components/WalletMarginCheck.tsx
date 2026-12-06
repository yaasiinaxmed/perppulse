"use client";

import { Loader2, Wallet } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtNum, fmtPrice, fmtUsd } from "@/lib/format";
import { deRiskPlan, simulate } from "@/lib/risk";
import type { WalletBalances } from "@/lib/types";
import { useTerminal } from "./terminal-context";
import { useWalletSession } from "./wallet-session";

type Coverage = "COVERED" | "TIGHT" | "UNDER-COLLATERALIZED";
const COVERAGE_TONE: Record<Coverage, string> = {
  COVERED: "border-pos/40 bg-pos/10 text-pos",
  TIGHT: "border-warn/50 bg-warn/10 text-warn",
  "UNDER-COLLATERALIZED": "border-neg/50 bg-neg/10 text-neg",
};

/**
 * Read-only wallet check: live SOL + USDC via Alchemy RPC and open Jupiter Perps positions.
 * Coverage ratio = deployable wallet value ÷ collateral the position needs for a 15% buffer.
 */
export function WalletMarginCheck() {
  const { data, market, input, walletAddress, setWalletAddress } = useTerminal();
  const [result, setResult] = useState<WalletBalances | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const solPrice = data?.markets.find((m) => m.symbol === "SOL")?.markPrice ?? null;

  const required = useMemo(() => {
    if (!market || !(input.entry > 0)) return null;
    const sim = simulate(input, market);
    return Math.max(input.collateral, deRiskPlan(input, market, sim, 0.15).requiredCollateral);
  }, [market, input]);

  const lookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/wallet?address=${encodeURIComponent(walletAddress.trim())}`);
      const json = (await res.json()) as WalletBalances & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Lookup failed");
      setResult(json);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Lookup failed");
    } finally {
      setLoading(false);
    }
  };

  // Signed-in wallet: check it automatically once.
  const { verifiedAddress } = useWalletSession();
  const autoChecked = useRef<string | null>(null);
  useEffect(() => {
    if (verifiedAddress && verifiedAddress === walletAddress.trim() && autoChecked.current !== verifiedAddress) {
      autoChecked.current = verifiedAddress;
      void lookup();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verifiedAddress, walletAddress]);

  const solUsd = result && solPrice != null ? result.sol * solPrice : null;
  const deployable = result ? result.usdc + (solUsd ?? 0) : 0;
  const ratio = result && required ? deployable / required : null;
  const coverage: Coverage | null = ratio == null ? null : ratio >= 1.5 ? "COVERED" : ratio >= 1 ? "TIGHT" : "UNDER-COLLATERALIZED";
  const share = deployable > 0 ? input.collateral / deployable : null;

  return (
    <div className="card p-5">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold">
        <Wallet className="size-4 text-brand" />
        Wallet margin check
      </h3>
      <p className="mt-1 text-xs text-muted">Live SOL + USDC via Alchemy RPC and open Jupiter Perps positions. Read-only: no connection or signing.</p>
      <form onSubmit={lookup} className="mt-3 flex gap-2">
        <input
          value={walletAddress}
          onChange={(e) => setWalletAddress(e.target.value)}
          placeholder="Solana wallet address"
          spellCheck={false}
          className="field num min-w-0 flex-1 text-xs"
          aria-label="Solana wallet address"
        />
        <button
          disabled={loading || walletAddress.trim().length < 32}
          className="flex items-center gap-1.5 rounded-lg border border-edge bg-raised px-3 text-xs font-semibold disabled:opacity-50"
        >
          {loading && <Loader2 className="size-3.5 animate-spin" />}Check
        </button>
      </form>
      {error && <p className="mt-2 text-xs text-neg">{error}</p>}
      {result && (
        <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
          {coverage && ratio != null && (
            <div className={`col-span-2 mb-2 flex items-center justify-between rounded-lg border px-3 py-2 ${COVERAGE_TONE[coverage]}`}>
              <span className="text-[11px] font-bold tracking-wide">{coverage}</span>
              <span className="num text-sm font-semibold">{ratio.toFixed(2)}x coverage</span>
            </div>
          )}
          <span className="text-muted">SOL</span>
          <span className="num text-right">
            {fmtNum(result.sol, 4)} <span className="text-faint">({solUsd == null ? "price n/a" : fmtUsd(solUsd, { compact: true })})</span>
          </span>
          <span className="text-muted">USDC</span>
          <span className="num text-right">{fmtUsd(result.usdc)}</span>
          <span className="text-muted">Deployable margin</span>
          <span className="num text-right font-semibold">{fmtUsd(deployable)}</span>
          <span className="text-muted">Needed for 15% buffer</span>
          <span className="num text-right">{required == null ? "—" : fmtUsd(required)}</span>
          <span className="text-muted">This trade uses</span>
          <span className={`num text-right font-semibold ${share == null ? "" : share > 0.25 ? "text-neg" : share > 0.1 ? "text-warn" : "text-pos"}`}>
            {share == null ? "—" : `${(share * 100).toFixed(1)}%`}
          </span>
          {share != null && share > 0.1 && (
            <p className="col-span-2 mt-1 text-[11px] text-warn">
              Risking over 10% of wallet on one {market?.perp ?? "perp"} position. A liquidation here is a portfolio-level drawdown.
            </p>
          )}
          <div className="col-span-2 mt-2 border-t border-edge pt-3">
            <div className="label">Open Jupiter Perps positions</div>
            {result.jupiterPositions == null ? (
              <p className="mt-1 text-[11px] text-faint">Jupiter positions API unavailable right now.</p>
            ) : result.jupiterPositions.length === 0 ? (
              <p className="mt-1 text-[11px] text-faint">No open positions.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {result.jupiterPositions.map((p, i) => {
                  const dist =
                    p.liquidationPrice && p.markPrice ? Math.abs(p.markPrice - p.liquidationPrice) / p.markPrice : null;
                  return (
                    <li key={i} className="rounded-lg border border-edge bg-base/60 p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">
                          <span className={p.side === "long" ? "text-pos" : "text-neg"}>{p.side.toUpperCase()}</span> {p.market}
                          {p.leverage != null && <span className="num ml-1 text-muted">{p.leverage.toFixed(1)}x</span>}
                        </span>
                        <span className={`num ${p.pnlUsd == null ? "" : p.pnlUsd >= 0 ? "text-pos" : "text-neg"}`}>
                          {fmtUsd(p.pnlUsd, { signed: true })}
                        </span>
                      </div>
                      <div className="num mt-1 flex flex-wrap justify-between gap-x-3 text-[11px] text-muted">
                        <span>size {fmtUsd(p.sizeUsd, { compact: true })}</span>
                        <span>liq {fmtPrice(p.liquidationPrice)}</span>
                        {dist != null && (
                          <span className={dist < 0.15 ? "text-neg" : "text-pos"}>{(dist * 100).toFixed(1)}% buffer</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <span className="col-span-2 mt-1 text-[10px] text-faint">via {result.provider} RPC · Jupiter Perps API</span>
        </div>
      )}
    </div>
  );
}
