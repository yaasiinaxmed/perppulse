export const SYMBOLS = ["SOL", "BTC", "ETH", "JUP", "JTO"] as const;
export type MarketSymbol = (typeof SYMBOLS)[number];
export type DataSource = "live" | "partial" | "stale";
export type PriceSource = "jupiter-perps" | "phoenix" | "jupiter-price" | "coingecko" | "stale";

/** Solana perp venues PerpPulse prices risk against. Parameters live in `venues.ts`. */
export type VenueId = "jupiter" | "phoenix";

/**
 * Venue-specific risk parameters for one market. The risk engine reads only this
 * shape, so any Solana perp venue (pool-based or orderbook) can be added without
 * touching the math.
 */
export interface VenueQuote {
  venue: VenueId;
  /** Max leverage to open a position. */
  maxLeverage: number;
  /** Maintenance margin as a share of notional, in basis points. */
  maintenanceMarginBps: number;
  /** Taker / open fee per side, in basis points. */
  takerFeeBps: number;
  /** Hourly carry as a decimal; positive = that side pays. Borrow fee (pool venues) or funding (orderbooks). */
  carryHourlyLong: number;
  carryHourlyShort: number;
  openInterestUsd: number | null;
  volume24hUsd: number | null;
  mark: number | null;
  /** live = from the venue's API/on-chain this cycle; stale = last good value; config = documented default. */
  params: "live" | "stale" | "config";
}

/** Jupiter Perps (Solana-native) market + JLP pool stats. Rates are decimals. */
export interface JupiterPerpStats {
  price: number;
  change24h: number;
  high24h: number;
  low24h: number;
  volume24hUsd: number;
  borrowHourlyLong: number;
  borrowHourlyShort: number;
  utilizationLong: number;
  utilizationShort: number;
  openFee: number;
  availableLiquidityUsd: number;
}

export interface FundingPoint {
  t: number;
  rate: number;
}

export interface Market {
  symbol: MarketSymbol;
  perp: `${MarketSymbol}-PERP`;
  name: string;
  markPrice: number;
  indexPrice: number;
  change24h: number;
  /** Hourly perp funding on Phoenix (decimal), the funding benchmark. null until the feed answers. */
  fundingHourly: number | null;
  fundingAnnualized: number | null;
  openInterestUsd: number | null;
  volume24hUsd: number | null;
  /** Per-venue risk parameters; a venue is absent when it does not list the market. */
  venues: Partial<Record<VenueId, VenueQuote>>;
  /** Annualized volatility used by the liquidation-touch and odds models. */
  annualVol: number;
  volSource: "realized-30d" | "assumption";
  fundingHistory: FundingPoint[];
  jupiter: JupiterPerpStats | null;
  priceSource: PriceSource;
  source: DataSource;
}

export interface FeedStatus {
  ok: boolean;
  /** Last successful fetch (ms epoch), or null if never. */
  lastOk: number | null;
  error?: string;
}

export interface MarketsResponse {
  markets: Market[];
  /** Symbols with no live or last-good price: hidden rather than faked. */
  unavailable: MarketSymbol[];
  updatedAt: number;
  feeds: { jupiterPerps: FeedStatus; jupiterPrice: FeedStatus; phoenix: FeedStatus; coingecko: FeedStatus };
}

export type RpcProvider = "alchemy" | "custom" | "public";

export interface NetworkStatus {
  ok: boolean;
  provider: RpcProvider | null;
  slot: number | null;
  blockHeight: number | null;
  epoch: number | null;
  epochProgress: number | null;
  tps: number | null;
  nonVoteTps: number | null;
  latencyMs: number | null;
  checkedAt: number;
}

export interface JupiterPosition {
  market: string;
  side: "long" | "short";
  sizeUsd: number | null;
  collateralUsd: number | null;
  entryPrice: number | null;
  markPrice: number | null;
  liquidationPrice: number | null;
  leverage: number | null;
  pnlUsd: number | null;
}

export interface WalletBalances {
  address: string;
  sol: number;
  usdc: number;
  provider: RpcProvider;
  /** Open Jupiter Perps positions; null when the positions API was unreachable. */
  jupiterPositions: JupiterPosition[] | null;
}

export type Direction = "LONG" | "SHORT";
export type HoldUnit = "hours" | "days";

export interface PositionInput {
  direction: Direction;
  /** Venue whose leverage cap, maintenance margin, fees and carry apply. */
  venue: VenueId;
  collateral: number;
  leverage: number;
  entry: number;
  exit: number;
  holdHours: number;
}

export type Verdict = "SAFE_BUFFER" | "TIGHT_MARGIN" | "FUNDING_DRAG_TRAP";

export interface SimResult {
  /** Venue actually applied (falls back to one that lists the market). */
  venue: VenueId;
  carryKind: "borrow" | "funding";
  maxLeverage: number;
  /** false when the venue's carry feed has not answered yet. */
  carryAvailable: boolean;
  carryHourly: number;
  feeRate: number;
  notional: number;
  size: number;
  mmr: number;
  liqPrice: number;
  liqPriceAfterHold: number;
  distancePct: number;
  distanceAfterHoldPct: number;
  grossPnl: number;
  fundingCost: number;
  fees: number;
  netPnl: number;
  roe: number;
  fundingShareOfProfit: number | null;
  fundingBreakevenHours: number | null;
  holdSigmaPct: number;
  liqTouchProb: number;
  recommendedMaxLeverage: number;
  volAdjustedMaxLeverage: number;
  exceedsVenueMax: boolean;
  targetBeyondLiq: boolean;
  marginHealth: number;
  verdict: Verdict;
  verdictLabel: string;
  guidance: string[];
}

export type PredictionCategory = "Price milestone" | "Solana ecosystem" | "Macro" | "Other";
export type PredictionSource = "predict";

/** On-chain PREDICT pm-AMM pool state, rescaled to now. USD units (USDC). */
export interface OnchainPool {
  marketPda: string;
  /** Base liquidity L₀ (per √second, as stored on-chain). */
  lZero: number;
  /** L_eff = L₀·√(T − t), the liquidity quoting right now. */
  lEff: number;
  reserveYes: number;
  reserveNo: number;
  endTs: number;
  totalLpShares: number;
  feeBps: number;
  resolved: boolean;
}

/** A price market on a perp underlying, parsed from the venue's strike data or question text. */
export interface PredictionUnderlying {
  symbol: MarketSymbol;
  strike: number;
  direction: "above" | "below";
  /** terminal = settles on the price at expiry; touch = resolves if the price trades through before expiry. */
  kind: "terminal" | "touch";
  /** Relative markets ("SOL -5% by …"): the move from the reference price. The strike is then resolved
   *  against the live mark, since the creation-time reference price is not stored on-chain. */
  movePct?: number;
}

/** A live market as reported by its venue. */
export interface LivePrediction {
  id: string;
  source: PredictionSource;
  url: string;
  question: string;
  category: PredictionCategory;
  resolves: string;
  /** YES mid (or last) price, 0–1. */
  yesPrice: number;
  yesBid: number | null;
  yesAsk: number | null;
  /** 24h change in YES price (0–1 points); null if the venue gives no 24h reference. */
  delta24h: number | null;
  /** pm-AMM pool value V = L_eff·φ(u), USD. */
  depthUsd: number | null;
  depthLabel: "pool value";
  volume24h: number | null;
  volumeUnit: "usd" | "contracts";
  underlying: PredictionUnderlying | null;
  /** On-chain pool; null when the market has no liquidity yet. */
  pool: OnchainPool | null;
}

export type PredictionSignal =
  | "YES UNDERPRICED"
  | "YES OVERPRICED"
  | "CROWDED CONSENSUS"
  | "MOMENTUM SPIKE"
  | "FAIRLY PRICED"
  | "NO QUANT MODEL";

export interface PredictionView extends LivePrediction {
  /** Model probability of YES; null when the market has no perp underlying to price from. */
  fairValue: number | null;
  edge: number | null;
  signal: PredictionSignal;
  daysLeft: number;
  modelNote: string;
  kellyQuarter: number | null;
  bestSide: "YES" | "NO" | null;
  payoffMultiple: number | null;
}

export interface PredictionsResponse {
  predictions: PredictionView[];
  updatedAt: number;
  feeds: { predict: FeedStatus & { count: number; total: number; settled: number; provider: RpcProvider | null } };
}

export interface BriefCheck {
  item: string;
  pass: boolean;
}

export interface Brief {
  subject: string;
  verdict: string;
  tone: "pos" | "neg" | "warn";
  marketRead: string;
  edge: string;
  trap: string;
  checklist: BriefCheck[];
  sizing: string;
  engine: "rules" | "openai";
  generatedAt: number;
}

/** Pre-Trade Risk Guard the trader locks before entering (stored in localStorage). */
export interface PreTradePlan {
  symbol: MarketSymbol;
  direction: Direction;
  maxLeverage: number;
  /** Max collateral at risk on this position (USD). */
  maxRiskUsd: number;
  lockedAt: number;
}
