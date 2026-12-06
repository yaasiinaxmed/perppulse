/**
 * Venue abstraction. PerpPulse is a venue-neutral risk and hedging layer for
 * Solana perps: the risk engine reads only a `VenueQuote` (max leverage,
 * maintenance margin, fees, carry), so pool-based and orderbook venues are
 * handled by the same math. Adding a venue means adding its config here and a
 * fetcher that fills a `VenueQuote`.
 *
 * Client-safe: no server imports.
 */
import type { Direction, Market, MarketSymbol, VenueId, VenueQuote } from "./types";

export interface VenueConfig {
  id: VenueId;
  name: string;
  kind: "pool" | "orderbook";
  /** What a position pays to stay open. */
  carryKind: "borrow" | "funding";
  url: string;
  blurb: string;
  /** Markets the venue lists, of those PerpPulse tracks. */
  markets: MarketSymbol[];
  /** PerpPulse can build an on-chain de-risk transaction for this venue. */
  executable: boolean;
  /** Documented defaults, used only until live parameters load (flagged "config"). */
  defaults: { maxLeverage: number; maintenanceMarginBps: number; takerFeeBps: number };
}

export const VENUES: Record<VenueId, VenueConfig> = {
  jupiter: {
    id: "jupiter",
    name: "Jupiter Perps",
    kind: "pool",
    carryKind: "borrow",
    url: "https://jup.ag/perps",
    blurb: "JLP pool, oracle-priced, hourly borrow fee",
    markets: ["SOL", "ETH", "BTC"],
    executable: true,
    // 250x opening cap (enforced by the Jupiter Perps API); custodies liquidate at 500x → 20 bps maintenance.
    defaults: { maxLeverage: 250, maintenanceMarginBps: 20, takerFeeBps: 6 },
  },
  phoenix: {
    id: "phoenix",
    name: "Phoenix",
    kind: "orderbook",
    carryKind: "funding",
    url: "https://phoenix.trade",
    blurb: "On-chain order book, hourly funding",
    markets: ["SOL", "ETH", "BTC", "JUP", "JTO"],
    executable: false,
    defaults: { maxLeverage: 10, maintenanceMarginBps: 500, takerFeeBps: 3.5 },
  },
};

export const VENUE_IDS: VenueId[] = ["jupiter", "phoenix"];

/** The requested venue if it lists the market, otherwise the first venue that does. */
export function resolveVenue(m: Market, preferred: VenueId): VenueQuote | null {
  return m.venues[preferred] ?? VENUE_IDS.map((v) => m.venues[v]).find((q): q is VenueQuote => q != null) ?? null;
}

export const carryFor = (q: VenueQuote, dir: Direction) => (dir === "LONG" ? q.carryHourlyLong : q.carryHourlyShort);
export const mmrOf = (q: VenueQuote) => q.maintenanceMarginBps / 10_000;
export const feeOf = (q: VenueQuote) => q.takerFeeBps / 10_000;

/** Highest leverage across venues listing the market (for display). */
export function bestMaxLeverage(m: Market): number {
  return Math.max(1, ...VENUE_IDS.map((v) => m.venues[v]?.maxLeverage ?? 0));
}
