import "server-only";
import { ASSETS } from "./assets";
import { cached, fetchJson } from "./cache";
import { readJupiterCustodyLimits } from "./jupiter-perps";
import {
  SYMBOLS,
  type FeedStatus,
  type FundingPoint,
  type JupiterPerpStats,
  type Market,
  type MarketSymbol,
  type MarketsResponse,
  type VenueId,
  type VenueQuote,
} from "./types";
import { VENUES } from "./venues";

/**
 * Live perp telemetry from Solana venues only.
 *
 *   Mark, 24h change/range     Jupiter Perps (SOL, ETH, BTC) → Phoenix mark → Jupiter Price v3 → CoinGecko spot
 *   Jupiter venue params       borrow fee, open fee (Jupiter Perps API); liquidation leverage (custody accounts on-chain via Alchemy)
 *   Phoenix venue params       funding/hr, OI, 24h volume (stats/latest); max leverage, maintenance, taker fee (exchange/markets)
 *   Funding history            Phoenix hourly funding rates (72h)
 *   Volatility                 30-day realized vol from Phoenix 4h candles
 *
 * Every field falls back to the last good live value held in memory (flagged "stale").
 * There is no bundled snapshot: a market with no live or last-good price is reported
 * as unavailable instead of being shown with made-up numbers.
 */

const PHX = "https://perp-api.phoenix.trade/v1";
const JUP_PERPS = "https://perps-api.jup.ag/v1";
const JUP_PRICE = "https://lite-api.jup.ag/price/v3";
const HOURS_PER_YEAR = 24 * 365;

export const MINTS: Record<MarketSymbol, string> = {
  SOL: "So11111111111111111111111111111111111111112",
  ETH: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
  BTC: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
  JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  JTO: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL",
};
const JUP_PERP_MARKETS = VENUES.jupiter.markets;
const PHX_MARKETS = VENUES.phoenix.markets;

// ---------- Jupiter ----------

interface JupMarketStats {
  price: string;
  priceChange24H: string;
  priceHigh24H: string;
  priceLow24H: string;
  volume: string;
}
interface JupPoolInfo {
  longBorrowRatePercent: string;
  shortBorrowRatePercent: string;
  longUtilizationPercent: string;
  shortUtilizationPercent: string;
  openFeePercent: string;
  longAvailableLiquidity: string;
  shortAvailableLiquidity: string;
}
type JupPrices = Record<string, { usdPrice: number; priceChange24h?: number } | undefined>;

async function fetchJupiterPerp(sym: MarketSymbol): Promise<JupiterPerpStats> {
  const mint = MINTS[sym];
  const [stats, pool] = await Promise.all([
    fetchJson<JupMarketStats>(`${JUP_PERPS}/market-stats?mint=${mint}`),
    fetchJson<JupPoolInfo>(`${JUP_PERPS}/pool-info?mint=${mint}`),
  ]);
  const price = Number(stats.price);
  if (!(price > 0)) throw new Error(`Jupiter Perps: bad price for ${sym}`);
  return {
    price,
    change24h: Number(stats.priceChange24H) / 100,
    high24h: Number(stats.priceHigh24H),
    low24h: Number(stats.priceLow24H),
    volume24hUsd: Number(stats.volume),
    borrowHourlyLong: Number(pool.longBorrowRatePercent) / 100,
    borrowHourlyShort: Number(pool.shortBorrowRatePercent) / 100,
    utilizationLong: Number(pool.longUtilizationPercent) / 100,
    utilizationShort: Number(pool.shortUtilizationPercent) / 100,
    openFee: Number(pool.openFeePercent) / 100,
    availableLiquidityUsd: Number(pool.longAvailableLiquidity) + Number(pool.shortAvailableLiquidity),
  };
}

async function fetchJupiterSpot(): Promise<JupPrices> {
  return fetchJson<JupPrices>(`${JUP_PRICE}?ids=${SYMBOLS.map((s) => MINTS[s]).join(",")}`);
}

// ---------- Phoenix ----------

interface PhxMarketCfg {
  symbol: string;
  marketStatus: string;
  takerFee: number;
  leverageTiers: { maxLeverage: number }[];
  riskFactors: { maintenance: number };
}
interface PhxParams {
  maxLeverage: number;
  maintenanceMarginBps: number;
  takerFeeBps: number;
}
interface PhxStats {
  mark_price: number;
  oracle_price: number;
  prev_day_mark_price: number;
  open_interest: number;
  day_volume_usd: number;
  /** Percent per hour. */
  current_funding_rate: number;
}

/** Risk parameters per market. `riskFactors.maintenance` is the maintenance requirement as a % of initial margin. */
function fetchPhoenixParams(): Promise<Partial<Record<MarketSymbol, PhxParams>>> {
  return cached("phoenix-params", 10 * 60_000, async () => {
    const rows = await fetchJson<PhxMarketCfg[]>(`${PHX}/view/exchange/markets`, {}, 8000);
    const out: Partial<Record<MarketSymbol, PhxParams>> = {};
    for (const sym of PHX_MARKETS) {
      const r = rows.find((x) => x.symbol === sym && x.marketStatus === "active");
      const maxLev = r?.leverageTiers?.[0]?.maxLeverage;
      if (!r || !(maxLev && maxLev > 0)) continue;
      const maintenanceShare = (r.riskFactors?.maintenance ?? 50) / 100;
      out[sym] = {
        maxLeverage: maxLev,
        maintenanceMarginBps: (maintenanceShare / maxLev) * 10_000,
        takerFeeBps: r.takerFee * 10_000,
      };
    }
    return out;
  });
}

async function fetchPhoenixStats(sym: MarketSymbol): Promise<PhxStats> {
  const s = await fetchJson<PhxStats>(`${PHX}/market/${sym}/stats/latest`);
  if (!(s.mark_price > 0)) throw new Error(`Phoenix: bad mark for ${sym}`);
  return s;
}

async function fetchFundingHistory(sym: MarketSymbol): Promise<FundingPoint[]> {
  const res = await fetchJson<{ rates: { timestamp: number; fundingRatePercentage: string }[] }>(`${PHX}/funding/${sym}/rates?limit=200`);
  const since = Date.now() - 72 * 3600_000;
  return res.rates
    .map((r) => ({ t: r.timestamp * 1000, rate: Number(r.fundingRatePercentage) / 100 }))
    .filter((r) => r.t >= since && Number.isFinite(r.rate))
    .sort((a, b) => a.t - b.t);
}

async function fetchRealizedVol(sym: MarketSymbol): Promise<number> {
  const endTime = Date.now();
  const rows = await fetchJson<{ close: number }[]>(
    `${PHX}/candles/${sym}?timeframe=4h&startTime=${endTime - 30 * 86_400_000}&endTime=${endTime}&limit=200`,
  );
  const closes = rows.map((r) => Number(r.close)).filter((c) => c > 0);
  if (closes.length < 30) throw new Error(`not enough candles for ${sym}`);
  const rets = closes.slice(1).map((c, i) => Math.log(c / closes[i]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(6 * 365);
}

// ---------- CoinGecko (last-resort spot) ----------

type CgPrice = Record<string, { usd?: number; usd_24h_change?: number }>;

async function fetchCoinGecko(): Promise<CgPrice> {
  const ids = SYMBOLS.map((s) => ASSETS[s].coingeckoId).join(",");
  const pro = process.env.COINGECKO_PRO_API_KEY?.trim();
  const demo = process.env.COINGECKO_DEMO_API_KEY?.trim();
  const base = pro ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const headers: Record<string, string> = {};
  if (pro) headers["x-cg-pro-api-key"] = pro;
  else if (demo) headers["x-cg-demo-api-key"] = demo;
  return fetchJson<CgPrice>(`${base}/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`, { headers });
}

// ---------- Assembly with last-good fallback ----------

const lastGood = new Map<MarketSymbol, Market>();
const feedState: MarketsResponse["feeds"] = {
  jupiterPerps: { ok: false, lastOk: null },
  jupiterPrice: { ok: false, lastOk: null },
  phoenix: { ok: false, lastOk: null },
  coingecko: { ok: false, lastOk: null },
};
const settled = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);
const errMsg = (r: PromiseSettledResult<unknown>) =>
  r.status === "rejected" ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : undefined;

function markFeed(f: FeedStatus, ok: boolean, error?: string) {
  f.ok = ok;
  if (ok) {
    f.lastOk = Date.now();
    delete f.error;
  } else if (error) f.error = error;
}

function bySymbol<T>(syms: MarketSymbol[], fn: (s: MarketSymbol) => Promise<T>, key: string, ttl: number) {
  return cached(key, ttl, async () => {
    const results = await Promise.allSettled(syms.map(fn));
    const out: Partial<Record<MarketSymbol, T>> = {};
    let error: string | undefined;
    syms.forEach((s, i) => {
      const v = settled(results[i]);
      if (v != null) out[s] = v;
      else error ??= errMsg(results[i]);
    });
    return { out, error };
  });
}

const loadHistories = () => bySymbol(PHX_MARKETS, fetchFundingHistory, "funding-history", 5 * 60_000);
const loadVols = () => bySymbol(PHX_MARKETS, fetchRealizedVol, "realized-vol", 30 * 60_000);

function jupiterQuote(jp: JupiterPerpStats, limits: { liquidationLeverage: number } | null): VenueQuote {
  const d = VENUES.jupiter.defaults;
  return {
    venue: "jupiter",
    maxLeverage: d.maxLeverage,
    maintenanceMarginBps: limits ? 10_000 / limits.liquidationLeverage : d.maintenanceMarginBps,
    takerFeeBps: jp.openFee > 0 ? jp.openFee * 10_000 : d.takerFeeBps,
    carryHourlyLong: jp.borrowHourlyLong,
    carryHourlyShort: jp.borrowHourlyShort,
    openInterestUsd: null,
    volume24hUsd: jp.volume24hUsd,
    mark: jp.price,
    params: "live",
  };
}

function phoenixQuote(st: PhxStats | undefined, params: PhxParams | undefined, prev: VenueQuote | undefined): VenueQuote | undefined {
  if (!st && !params && !prev) return undefined;
  const d = VENUES.phoenix.defaults;
  const funding = st ? st.current_funding_rate / 100 : null;
  return {
    venue: "phoenix",
    maxLeverage: params?.maxLeverage ?? prev?.maxLeverage ?? d.maxLeverage,
    maintenanceMarginBps: params?.maintenanceMarginBps ?? prev?.maintenanceMarginBps ?? d.maintenanceMarginBps,
    takerFeeBps: params?.takerFeeBps ?? prev?.takerFeeBps ?? d.takerFeeBps,
    // Funding is directional: longs pay a positive rate, shorts receive it.
    carryHourlyLong: funding ?? prev?.carryHourlyLong ?? 0,
    carryHourlyShort: funding != null ? -funding : (prev?.carryHourlyShort ?? 0),
    openInterestUsd: st ? st.open_interest * st.mark_price : (prev?.openInterestUsd ?? null),
    volume24hUsd: st?.day_volume_usd ?? prev?.volume24hUsd ?? null,
    mark: st?.mark_price ?? prev?.mark ?? null,
    params: st && params ? "live" : prev ? "stale" : "config",
  };
}

export function getMarkets(): Promise<MarketsResponse> {
  return cached("markets", 15_000, async () => {
    const [jupPerpR, jupSpotR, phxStatsR, phxParamsR, custodyR, histR, volR] = await Promise.allSettled([
      bySymbol(JUP_PERP_MARKETS, fetchJupiterPerp, "jup-perp", 10_000),
      fetchJupiterSpot(),
      bySymbol(PHX_MARKETS, fetchPhoenixStats, "phx-stats", 10_000),
      fetchPhoenixParams(),
      cached("jup-custody", 60 * 60_000, readJupiterCustodyLimits),
      loadHistories(),
      loadVols(),
    ]);
    const jupPerp = settled(jupPerpR)?.out ?? {};
    const jupSpot = settled(jupSpotR) ?? {};
    const phxStats = settled(phxStatsR)?.out ?? {};
    const phxParams = settled(phxParamsR) ?? {};
    const custody = settled(custodyR);
    const hist = settled(histR)?.out ?? {};
    const vols = settled(volR)?.out ?? {};

    markFeed(feedState.jupiterPerps, Object.keys(jupPerp).length > 0, settled(jupPerpR)?.error ?? errMsg(jupPerpR));
    markFeed(feedState.jupiterPrice, Object.keys(jupSpot).length > 0, errMsg(jupSpotR));
    markFeed(feedState.phoenix, Object.keys(phxStats).length > 0, settled(phxStatsR)?.error ?? errMsg(phxStatsR));

    // CoinGecko only when every Solana venue misses a price.
    const needCg = SYMBOLS.some((s) => !jupPerp[s] && !phxStats[s] && !jupSpot[MINTS[s]]);
    let cg: CgPrice = {};
    if (needCg) {
      try {
        cg = await fetchCoinGecko();
        markFeed(feedState.coingecko, true);
      } catch (e) {
        markFeed(feedState.coingecko, false, e instanceof Error ? e.message : String(e));
      }
    }

    const markets: Market[] = [];
    const unavailable: MarketSymbol[] = [];
    for (const sym of SYMBOLS) {
      const meta = ASSETS[sym];
      const prev = lastGood.get(sym);
      const jp = jupPerp[sym];
      const px = phxStats[sym];
      const js = jupSpot[MINTS[sym]];
      const c = cg[meta.coingeckoId];

      let price: { mark: number; change: number; source: Market["priceSource"] } | null = null;
      if (jp) price = { mark: jp.price, change: jp.change24h, source: "jupiter-perps" };
      else if (px) price = { mark: px.mark_price, change: px.prev_day_mark_price > 0 ? px.mark_price / px.prev_day_mark_price - 1 : 0, source: "phoenix" };
      else if (js && js.usdPrice > 0) price = { mark: js.usdPrice, change: (js.priceChange24h ?? 0) / 100, source: "jupiter-price" };
      else if (c?.usd) price = { mark: c.usd, change: (c.usd_24h_change ?? 0) / 100, source: "coingecko" };
      else if (prev) price = { mark: prev.markPrice, change: prev.change24h, source: "stale" };

      if (!price) {
        unavailable.push(sym);
        continue;
      }

      const venues: Partial<Record<VenueId, VenueQuote>> = {};
      if (JUP_PERP_MARKETS.includes(sym)) {
        const q = jp ? jupiterQuote(jp, custody?.[sym] ?? null) : prev?.venues.jupiter ? { ...prev.venues.jupiter, params: "stale" as const } : undefined;
        if (q) venues.jupiter = q;
      }
      if (PHX_MARKETS.includes(sym)) {
        const q = phoenixQuote(px, phxParams[sym], prev?.venues.phoenix);
        if (q) venues.phoenix = q;
      }

      const ph = venues.phoenix;
      const fundingHourly = px ? px.current_funding_rate / 100 : (prev?.fundingHourly ?? null);
      const realized = vols[sym] ?? (prev?.volSource === "realized-30d" ? prev.annualVol : undefined);
      const freshPrice = price.source !== "stale";
      const market: Market = {
        symbol: sym,
        perp: `${sym}-PERP`,
        name: meta.name,
        markPrice: price.mark,
        indexPrice: px?.oracle_price ?? price.mark,
        change24h: price.change,
        fundingHourly,
        fundingAnnualized: fundingHourly == null ? null : fundingHourly * HOURS_PER_YEAR,
        openInterestUsd: ph?.openInterestUsd ?? null,
        volume24hUsd: (jp?.volume24hUsd ?? 0) + (px?.day_volume_usd ?? 0) || (prev?.volume24hUsd ?? null),
        venues,
        annualVol: realized ?? meta.fallbackVol,
        volSource: realized != null ? "realized-30d" : "assumption",
        fundingHistory: hist[sym] ?? prev?.fundingHistory ?? [],
        jupiter: jp ?? (JUP_PERP_MARKETS.includes(sym) ? (prev?.jupiter ?? null) : null),
        priceSource: price.source,
        source: freshPrice && px ? "live" : freshPrice ? "partial" : "stale",
      };
      if (freshPrice) lastGood.set(sym, market);
      markets.push(market);
    }

    return { markets, unavailable, updatedAt: Date.now(), feeds: structuredClone(feedState) };
  });
}
