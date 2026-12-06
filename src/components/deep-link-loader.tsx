"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { SYMBOLS, type MarketSymbol } from "@/lib/types";
import { useTerminal } from "./terminal-context";

const num = (v: string | null) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n > 0 ? n : undefined;
};

/**
 * Applies `/risk?market=SOL&side=SHORT&collateral=…&leverage=…&entry=…&target=…&hold=…` (hold in hours)
 * to the risk calculator once, then strips the query so later edits aren't overwritten.
 */
export function DeepLinkLoader() {
  const params = useSearchParams();
  const router = useRouter();
  const { applyDeepLink } = useTerminal();
  const applied = useRef<string | null>(null);

  useEffect(() => {
    const raw = params.toString();
    const market = params.get("market")?.toUpperCase().replace("-PERP", "") as MarketSymbol | undefined;
    if (!raw || !market || !SYMBOLS.includes(market) || applied.current === raw) return;
    applied.current = raw;
    const side = params.get("side")?.toUpperCase();
    const venue = params.get("venue");
    applyDeepLink({
      market,
      venue: venue === "jupiter" || venue === "phoenix" ? venue : undefined,
      side: side === "SHORT" ? "SHORT" : side === "LONG" ? "LONG" : undefined,
      collateral: num(params.get("collateral")),
      leverage: num(params.get("leverage")),
      entry: num(params.get("entry")),
      target: num(params.get("target")),
      holdHours: num(params.get("hold")),
    });
    router.replace("/risk", { scroll: false });
  }, [params, applyDeepLink, router]);

  return null;
}
