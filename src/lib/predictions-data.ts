import "server-only";
import { PublicKey } from "@solana/web3.js";
import { cached } from "./cache";
import { getMarkets } from "./perps-data";
import { evaluatePrediction } from "./predictions-model";
import { withConnection } from "./solana";
import type {
  FeedStatus,
  LivePrediction,
  MarketSymbol,
  OnchainPool,
  PredictionCategory,
  PredictionUnderlying,
  PredictionsResponse,
  PredictionView,
  RpcProvider,
} from "./types";

/**
 * Live prediction markets from PREDICT's pm-AMM program on Solana mainnet
 * (GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y), read directly from chain.
 *
 * PerpPulse is an analytics layer on top of these pools, not a competing venue:
 * it reads each Market account, rescales reserves to now (L_eff = L₀·√(T − t)),
 * and prices YES with the pm-AMM invariant P = Φ((y − x) / L_eff).
 *
 * Discovery uses getProgramAccounts over the Alchemy-first RPC chain. Alchemy's
 * free tier rate-limits that call for this program, in which case the next
 * endpoint answers; the provider that served the data is reported in `feeds`.
 * Nothing is synthesized: with no RPC answer the last good list is served.
 */

export const PM_AMM_PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Current Market account size; older layouts are skipped, per the PREDICT docs. */
const MARKET_DATA_SIZE = 443;
export const SWAP_FEE_BPS = 200;

const ASSET_PATTERNS: [RegExp, MarketSymbol][] = [
  [/\b(bitcoin|btc)\b/i, "BTC"],
  [/\b(ethereum|eth)\b/i, "ETH"],
  [/\b(solana|sol)\b/i, "SOL"],
  [/\bjup\b|\bjupiter token\b/i, "JUP"],
  [/\b(jito|jto)\b/i, "JTO"],
];
const SOLANA_ECOSYSTEM = /\b(solana|jupiter|jup|phantom|pump\.?fun|bonk|jito|raydium|firedancer|predict|helium|backpack|drift|tensor|magic eden|pyth|phoenix)\b/i;
const MACRO = /\b(fed|fomc|federal reserve|rate cut|rate hike|interest rate|cpi|inflation|recession|gdp|unemployment|payrolls|treasury|tariff)\b/i;

/** Parses "Will SOL close above $56?" style questions into a priceable underlying. */
export function parseUnderlying(q: string): PredictionUnderlying | null {
  const asset = ASSET_PATTERNS.find(([re]) => re.test(q))?.[1];
  const price = q.match(/\$\s?([\d,]+(?:\.\d+)?)\s*([km])?\b/i);
  if (asset && !price) return parseRelative(q, asset);
  if (!asset || !price) return null;
  let strike = Number(price[1].replace(/,/g, ""));
  if (price[2]?.toLowerCase() === "k") strike *= 1e3;
  if (price[2]?.toLowerCase() === "m") strike *= 1e6;
  if (!(strike > 0)) return null;
  const below = /\b(below|under|lower than|less than|dip|fall|drop|sink)\b/i.test(q);
  const above = /\b(above|over|higher than|greater than|reach|hit|exceed|at least|surpass|top)\b/i.test(q);
  if (below === above) return null;
  const touch = /\b(reach|hit|dip|fall to|drop to|touch|surpass|before)\b/i.test(q);
  return { symbol: asset, strike, direction: below ? "below" : "above", kind: touch ? "touch" : "terminal" };
}

/** "SOL -5% by Dec 11", "BTC up 10% by Friday", "ETH drops 8% before …" → relative barrier/close market. */
function parseRelative(q: string, asset: MarketSymbol): PredictionUnderlying | null {
  const signed = q.match(/([+\-−])\s?(\d+(?:\.\d+)?)\s?%/);
  const worded = q.match(/\b(up|rise|rises|rally|gain|pump|down|fall|falls|drop|drops|dump|decline)s?\s+(?:by\s+)?(\d+(?:\.\d+)?)\s?%/i);
  let move: number | null = null;
  if (signed) move = (signed[1] === "+" ? 1 : -1) * Number(signed[2]) / 100;
  else if (worded) move = (/^(up|rise|rises|rally|gain|pump)/i.test(worded[1]) ? 1 : -1) * Number(worded[2]) / 100;
  if (move == null || !Number.isFinite(move) || move === 0 || Math.abs(move) >= 1) return null;
  const terminal = /\b(close|closes|settle|settles|at expiry|on )\b/i.test(q) && !/\bby\b|\bbefore\b/i.test(q);
  return { symbol: asset, strike: 0, direction: move < 0 ? "below" : "above", kind: terminal ? "terminal" : "touch", movePct: move };
}

function classify(q: string, u: PredictionUnderlying | null): PredictionCategory {
  if (u) return "Price milestone";
  if (MACRO.test(q)) return "Macro";
  if (SOLANA_ECOSYSTEM.test(q)) return "Solana ecosystem";
  return "Other";
}

// ---------- On-chain read ----------

export interface RawMarketAccount {
    endTs: { toNumber(): number };
    lastAccrualTs: { toNumber(): number };
    lZero: unknown;
    reserveYes: unknown;
    reserveNo: unknown;
    totalLpShares: unknown;
    resolved: boolean;
    winningSide: number;
    name: number[];
    initialPriceBps: number;
    authority: PublicKey;
}
interface RawMarket {
  publicKey: PublicKey;
  account: RawMarketAccount;
}

type PmMath = typeof import("@pm-amm/sdk/math");

/** Rescales stored reserves (last accrual) to now with L_eff = L₀·√(T − t). Null when the pool is unfunded. */
export function poolFromAccount(pda: string, m: RawMarketAccount, math: PmMath, nowSec = Date.now() / 1000): OnchainPool | null {
  const toNum = (v: unknown) => math.i80f48ToNumber(v as Parameters<typeof math.i80f48ToNumber>[0]);
  const endTs = m.endTs.toNumber();
  const lZeroRaw = toNum(m.lZero);
  const lpShares = Number(String(m.totalLpShares)) || 0;
  if (!(lZeroRaw > 0 && lpShares > 0)) return null;
  const lEff = lZeroRaw * Math.sqrt(Math.max(endTs - nowSec, 1));
  const lLast = lZeroRaw * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  return {
    marketPda: pda,
    lZero: lZeroRaw / 1e6,
    lEff: lEff / 1e6,
    reserveYes: (toNum(m.reserveYes) * lEff) / lLast / 1e6,
    reserveNo: (toNum(m.reserveNo) * lEff) / lLast / 1e6,
    endTs,
    totalLpShares: lpShares / 1e6,
    feeBps: SWAP_FEE_BPS,
    resolved: m.resolved || endTs <= nowSec,
  };
}

interface PredictSnapshot {
  rows: LivePrediction[];
  total: number;
  settled: number;
  provider: RpcProvider;
}

async function fetchPredict(): Promise<PredictSnapshot> {
  const [{ PmAmmClient, decodeName }, math] = await Promise.all([import("@pm-amm/sdk"), import("@pm-amm/sdk/math")]);
  const { value: all, provider } = await withConnection((c) =>
    PmAmmClient.readOnly(c, new PublicKey(PM_AMM_PROGRAM), new PublicKey(USDC)).fetchAllMarkets(MARKET_DATA_SIZE) as Promise<RawMarket[]>,
  );
  const now = Date.now() / 1000;
  const rows: LivePrediction[] = [];
  let settled = 0;
  for (const { publicKey, account: m } of all) {
    const endTs = m.endTs.toNumber();
    if (m.resolved || endTs <= now) {
      settled++;
      continue;
    }
    const question = decodeName(m.name).replace(/[​-‍﻿]/g, "").trim() || `Market ${publicKey.toBase58().slice(0, 6)}`;
    const pool = poolFromAccount(publicKey.toBase58(), m, math, now);
    // Unfunded markets: the creator's seed price is the only quote.
    const yes = pool ? math.capitalPhi((pool.reserveNo - pool.reserveYes) / pool.lEff) : (m.initialPriceBps || 5000) / 10_000;
    if (!Number.isFinite(yes)) continue;
    const underlying = parseUnderlying(question);
    rows.push({
      id: `predict:${publicKey.toBase58()}`,
      source: "predict",
      url: `https://solscan.io/account/${publicKey.toBase58()}`,
      question,
      category: classify(question, underlying),
      resolves: new Date(endTs * 1000).toISOString(),
      yesPrice: Math.min(0.999, Math.max(0.001, yes)),
      yesBid: null,
      yesAsk: null,
      delta24h: null,
      depthUsd: pool ? pool.lEff * math.phi(math.phiInv(Math.min(0.999, Math.max(0.001, yes)))) : null,
      depthLabel: "pool value",
      volume24h: null,
      volumeUnit: "usd",
      underlying,
      pool,
    });
  }
  return { rows, total: all.length, settled, provider };
}

// ---------- Cache + feed status ----------

let lastGood: PredictSnapshot | null = null;
const feed: FeedStatus = { ok: false, lastOk: null };

export function getPredictions(): Promise<PredictionsResponse> {
  return cached("predictions", 60_000, async () => {
    try {
      lastGood = await fetchPredict();
      feed.ok = true;
      feed.lastOk = Date.now();
      delete feed.error;
    } catch (e) {
      feed.ok = false;
      feed.error = e instanceof Error ? e.message.slice(0, 160) : String(e);
    }
    const { markets } = await getMarkets();
    const snap = lastGood;
    const predictions: PredictionView[] = (snap?.rows ?? [])
      .map((p) => evaluatePrediction(p, markets))
      .sort((a, b) => (b.depthUsd ?? -1) - (a.depthUsd ?? -1) || a.daysLeft - b.daysLeft);
    return {
      predictions,
      updatedAt: Date.now(),
      feeds: {
        predict: { ...feed, count: predictions.length, total: snap?.total ?? 0, settled: snap?.settled ?? 0, provider: snap?.provider ?? null },
      },
    };
  });
}

export async function getPrediction(id: string): Promise<PredictionView | null> {
  const { predictions } = await getPredictions();
  return predictions.find((p) => p.id === id) ?? null;
}
