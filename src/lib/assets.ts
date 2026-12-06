import type { MarketSymbol } from "./types";

/**
 * Static configuration only, no market data. `fallbackVol` is used solely when
 * 30-day realized volatility cannot be computed, and is labelled "assumption" in
 * the UI. Venue leverage caps live in `venues.ts`.
 */
export interface AssetMeta {
  name: string;
  coingeckoId: string;
  fallbackVol: number;
}

export const ASSETS: Record<MarketSymbol, AssetMeta> = {
  SOL: { name: "Solana", coingeckoId: "solana", fallbackVol: 0.85 },
  BTC: { name: "Bitcoin", coingeckoId: "bitcoin", fallbackVol: 0.55 },
  ETH: { name: "Ethereum", coingeckoId: "ethereum", fallbackVol: 0.7 },
  JUP: { name: "Jupiter", coingeckoId: "jupiter-exchange-solana", fallbackVol: 1.1 },
  JTO: { name: "Jito", coingeckoId: "jito-governance-token", fallbackVol: 1.1 },
};
