"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocalStorage } from "@/lib/client-hooks";
import type { Direction, HoldUnit, PreTradePlan, Market, MarketSymbol, MarketsResponse, PositionInput, VenueId } from "@/lib/types";
import { VENUES } from "@/lib/venues";

export interface PositionState {
  direction: Direction;
  venue: VenueId;
  collateral: number;
  leverage: number;
  entry: number;
  exit: number;
  holdValue: number;
  holdUnit: HoldUnit;
}

export interface DeepLink {
  market: MarketSymbol;
  venue?: VenueId;
  side?: Direction;
  collateral?: number;
  leverage?: number;
  entry?: number;
  target?: number;
  holdHours?: number;
}

interface TerminalValue {
  walletAddress: string;
  setWalletAddress: (a: string) => void;
  plan: PreTradePlan | null;
  lockPlan: (plan: PreTradePlan) => void;
  unlockPlan: () => void;
  applyDeepLink: (link: DeepLink) => void;
  data: MarketsResponse | null;
  error: boolean;
  symbol: MarketSymbol;
  market: Market | null;
  position: PositionState;
  input: PositionInput;
  presetTick: number;
  selectMarket: (s: MarketSymbol) => void;
  updatePosition: (patch: Partial<PositionState>) => void;
  loadHighRiskTrade: () => void;
}

const Ctx = createContext<TerminalValue | null>(null);

const DEFAULT_POSITION: PositionState = {
  direction: "LONG",
  venue: "jupiter",
  collateral: 1000,
  leverage: 5,
  entry: 0,
  exit: 0,
  holdValue: 3,
  holdUnit: "days",
};

const roundPrice = (p: number) => Number(p.toPrecision(p >= 1000 ? 6 : 5));

const PLAN_KEY = "perppulse.plan.v1";
const WALLET_KEY = "perppulse.wallet.v1";

// Stored values are validated on read (storage may be empty, old or hand-edited).
const parsePlan = (raw: unknown): PreTradePlan | null => (raw && typeof raw === "object" ? (raw as PreTradePlan) : null);
const parseWallet = (raw: unknown): string => (typeof raw === "string" ? raw : "");

export function TerminalProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<MarketsResponse | null>(null);
  const [error, setError] = useState(false);
  const [symbol, setSymbol] = useState<MarketSymbol>("SOL");
  const [position, setPosition] = useState<PositionState>(DEFAULT_POSITION);
  const [presetTick, setPresetTick] = useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const pendingPreset = useRef(false);
  // Browser storage can be unavailable (private mode, blocked site data): useLocalStorage guards every access.
  const [walletAddress, storeWallet] = useLocalStorage(WALLET_KEY, parseWallet);
  const [plan, storePlan] = useLocalStorage(PLAN_KEY, parsePlan);

  const setWalletAddress = useCallback((a: string) => storeWallet(a.trim() ? a : null), [storeWallet]);
  const lockPlan = useCallback((p: PreTradePlan) => storePlan(p), [storePlan]);
  const unlockPlan = useCallback(() => storePlan(null), [storePlan]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/markets");
        if (!res.ok) throw new Error();
        const json = (await res.json()) as MarketsResponse;
        if (alive) {
          setData(json);
          setError(false);
        }
      } catch {
        if (alive) setError(true);
      }
    };
    load();
    const id = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const market = data?.markets.find((m) => m.symbol === symbol) ?? null;

  // Seed entry (and target, if unset) from the live mark the first time a market's data arrives.
  if (market && !(position.entry > 0)) {
    const dir = position.direction === "LONG" ? 1 : -1;
    setPosition((p) => ({
      ...p,
      entry: roundPrice(market.markPrice),
      exit: p.exit > 0 ? p.exit : roundPrice(market.markPrice * (1 + dir * 0.05)),
    }));
  }

  const applyDeepLink = useCallback((link: DeepLink) => {
    setSymbol(link.market);
    setPosition((p) => {
      const hours = link.holdHours ?? null;
      return {
        ...p,
        direction: link.side ?? p.direction,
        venue: link.venue ?? (VENUES.jupiter.markets.includes(link.market) ? p.venue : "phoenix"),
        collateral: link.collateral && link.collateral > 0 ? link.collateral : p.collateral,
        leverage: link.leverage && link.leverage >= 1 ? Math.min(250, link.leverage) : p.leverage,
        entry: link.entry && link.entry > 0 ? link.entry : 0,
        exit: link.target && link.target > 0 ? link.target : 0,
        holdValue: hours == null ? p.holdValue : hours >= 48 ? +(hours / 24).toFixed(1) : Math.max(1, Math.round(hours)),
        holdUnit: hours == null ? p.holdUnit : hours >= 48 ? "days" : "hours",
      };
    });
    setPresetTick((t) => t + 1);
    setTimeout(() => document.getElementById("simulator")?.scrollIntoView({ behavior: "smooth", block: "start" }), 200);
  }, []);

  const selectMarket = useCallback(
    (s: MarketSymbol) => {
      setSymbol(s);
      const m = data?.markets.find((x) => x.symbol === s);
      setPosition((p) => {
        const dir = p.direction === "LONG" ? 1 : -1;
        return m
          ? {
              ...p,
              venue: m.venues[p.venue] ? p.venue : VENUES.jupiter.markets.includes(s) ? "jupiter" : "phoenix",
              entry: roundPrice(m.markPrice),
              exit: roundPrice(m.markPrice * (1 + dir * 0.05)),
              leverage: Math.min(p.leverage, (m.venues[p.venue] ?? m.venues.jupiter ?? m.venues.phoenix)?.maxLeverage ?? 10),
            }
          : { ...p, entry: 0, exit: 0 };
      });
    },
    [data],
  );

  const updatePosition = useCallback((patch: Partial<PositionState>) => setPosition((p) => ({ ...p, ...patch })), []);

  const loadHighRiskTrade = useCallback(() => {
    const sol = data?.markets.find((m) => m.symbol === "SOL");
    if (!sol) return; // no live SOL price yet: never preload a made-up mark
    const mark = sol.markPrice;
    setSymbol("SOL");
    setPosition({
      direction: "LONG",
      venue: "jupiter",
      collateral: 5000,
      leverage: 35,
      entry: roundPrice(mark),
      exit: roundPrice(mark * 1.06),
      holdValue: 5,
      holdUnit: "days",
    });
    setPresetTick((t) => t + 1);
    if (pathname !== "/risk") {
      pendingPreset.current = true;
      router.push("/risk");
    } else {
      document.getElementById("simulator")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [data, pathname, router]);

  useEffect(() => {
    if (pathname === "/risk" && pendingPreset.current) {
      pendingPreset.current = false;
      setTimeout(() => document.getElementById("simulator")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    }
  }, [pathname]);

  const input = useMemo<PositionInput>(
    () => ({
      direction: position.direction,
      venue: position.venue,
      collateral: position.collateral,
      leverage: position.leverage,
      entry: position.entry,
      exit: position.exit,
      holdHours: Math.max(1, position.holdValue * (position.holdUnit === "days" ? 24 : 1)),
    }),
    [position],
  );

  const value = useMemo(
    () => ({
      data,
      error,
      symbol,
      market,
      position,
      input,
      presetTick,
      selectMarket,
      updatePosition,
      loadHighRiskTrade,
      walletAddress,
      setWalletAddress,
      plan,
      lockPlan,
      unlockPlan,
      applyDeepLink,
    }),
    [data, error, symbol, market, position, input, presetTick, selectMarket, updatePosition, loadHighRiskTrade, walletAddress, setWalletAddress, plan, lockPlan, unlockPlan, applyDeepLink],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTerminal(): TerminalValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTerminal must be used inside TerminalProvider");
  return v;
}
