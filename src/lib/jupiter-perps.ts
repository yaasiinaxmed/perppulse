import "server-only";
import { createHash } from "node:crypto";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { USDC_MINT, withConnection } from "./solana";
import type { MarketSymbol, RpcProvider } from "./types";

/**
 * Jupiter Perpetuals on Solana mainnet, read and written directly on-chain.
 *
 * Positions are PDAs, so a wallet's positions are found by deriving every
 * (market, side, collateral) PDA and reading them in one getMultipleAccounts call
 * over Alchemy: no getProgramAccounts scan and no third-party indexer.
 *
 * Two rescue modes, both owner-signed only (any wallet or Blink client can sign):
 *  - Add collateral: `createIncreasePositionMarketRequest` with sizeUsdDelta = 0 and
 *    collateralTokenDelta = the USDC top-up.
 *  - Auto-deleverage: `createDecreasePositionMarketRequest` with collateralUsdDelta = 0
 *    and sizeUsdDelta = the cut. Collateral stays in the position (minus the realised
 *    share of PnL and fees), so leverage falls and liquidation moves away.
 * Jupiter's keepers then fulfil the request.
 */

export const JUP_PERPS_PROGRAM = new PublicKey("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu");
export const JLP_POOL = new PublicKey("5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq");
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const USDC = new PublicKey(USDC_MINT);

export type JupAsset = "SOL" | "ETH" | "BTC";
type CustodyName = JupAsset | "USDC" | "USDT";
export const JUP_ASSETS: JupAsset[] = ["SOL", "ETH", "BTC"];
export const isJupAsset = (s: string): s is JupAsset => (JUP_ASSETS as string[]).includes(s);

const CUSTODY: Record<CustodyName, PublicKey> = {
  SOL: new PublicKey("7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz"),
  ETH: new PublicKey("AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn"),
  BTC: new PublicKey("5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm"),
  USDC: new PublicKey("G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa"),
  USDT: new PublicKey("4vkNeXiYEUizLdrpdPS1eC2mccyM4NUPRtERrk6ZETkk"),
};
/** Decimals of each custody's collateral token (for the swap minimum-out on non-USDC collateral). */
const CUSTODY_DECIMALS: Record<CustodyName, number> = { SOL: 9, ETH: 8, BTC: 8, USDC: 6, USDT: 6 };

const anchorDisc = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
const CREATE_INCREASE_MARKET_REQUEST = anchorDisc("create_increase_position_market_request");
const CREATE_DECREASE_MARKET_REQUEST = anchorDisc("create_decrease_position_market_request");

const PERPETUALS_PDA = PublicKey.findProgramAddressSync([Buffer.from("perpetuals")], JUP_PERPS_PROGRAM)[0];
const EVENT_AUTHORITY = PublicKey.findProgramAddressSync([Buffer.from("__event_authority")], JUP_PERPS_PROGRAM)[0];

const SIDE = { long: 1, short: 2 } as const;
export type Side = keyof typeof SIDE;

export function positionPda(owner: PublicKey, asset: JupAsset, collateral: CustodyName, side: Side): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), owner.toBuffer(), JLP_POOL.toBuffer(), CUSTODY[asset].toBuffer(), CUSTODY[collateral].toBuffer(), Buffer.from([SIDE[side]])],
    JUP_PERPS_PROGRAM,
  )[0];
}

/** Request PDA seeds end with the RequestChange byte: 1 = increase, 2 = decrease. */
function positionRequestPda(position: PublicKey, counter: bigint, change: "increase" | "decrease"): PublicKey {
  const c = Buffer.alloc(8);
  c.writeBigUInt64LE(counter);
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position_request"), position.toBuffer(), c, Buffer.from([change === "increase" ? 1 : 2])],
    JUP_PERPS_PROGRAM,
  )[0];
}

// ---------- Custody limits ----------

/** Custody.pricing.maxLeverage (BPS) sits at byte 175: 8 disc + 3×32 keys + decimals + isStable + OracleParams(45) + 3×u64. */
const CUSTODY_MAX_LEVERAGE_OFFSET = 175;

/** Liquidation leverage per market, read from the custody accounts (e.g. 500x → 0.2% maintenance). */
export async function readJupiterCustodyLimits(): Promise<Partial<Record<MarketSymbol, { liquidationLeverage: number }>>> {
  const { value } = await withConnection((c) => c.getMultipleAccountsInfo(JUP_ASSETS.map((a) => CUSTODY[a])));
  const out: Partial<Record<MarketSymbol, { liquidationLeverage: number }>> = {};
  value.forEach((acc, i) => {
    if (!acc || acc.data.length < CUSTODY_MAX_LEVERAGE_OFFSET + 8) return;
    const lev = Number(acc.data.readBigUInt64LE(CUSTODY_MAX_LEVERAGE_OFFSET)) / 10_000;
    if (lev > 1) out[JUP_ASSETS[i]] = { liquidationLeverage: lev };
  });
  return out;
}

// ---------- Positions ----------

export interface OnchainPosition {
  pubkey: string;
  owner: string;
  asset: JupAsset;
  side: Side;
  collateralToken: CustodyName;
  entryPrice: number;
  sizeUsd: number;
  collateralUsd: number;
  openTime: number;
  /** From the Jupiter Perps API when reachable (includes fees and accrued borrow). */
  liquidationPrice: number | null;
  markPrice: number | null;
  pnlUsd: number | null;
  leverage: number;
}

/** Position account layout (after the 8-byte discriminator). */
function decodePosition(data: Buffer) {
  return {
    owner: new PublicKey(data.subarray(8, 40)),
    openTime: Number(data.readBigInt64LE(136)),
    side: data[152],
    price: Number(data.readBigUInt64LE(153)) / 1e6,
    sizeUsd: Number(data.readBigUInt64LE(161)) / 1e6,
    collateralUsd: Number(data.readBigUInt64LE(169)) / 1e6,
  };
}

interface ApiPosition {
  positionPubkey?: string;
  liquidationPrice?: string;
  markPrice?: string;
  pnlAfterFeesUsd?: string;
  leverage?: string;
}

async function apiPositions(owner: string): Promise<Map<string, ApiPosition>> {
  try {
    const res = await fetch(`https://perps-api.jup.ag/v1/positions?walletAddress=${owner}`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return new Map();
    const json = (await res.json()) as { dataList?: ApiPosition[] };
    return new Map((json.dataList ?? []).filter((p) => p.positionPubkey).map((p) => [p.positionPubkey!, p]));
  } catch {
    return new Map();
  }
}

const n = (v: string | undefined) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);

/** All open Jupiter Perps positions for `owner`, read from chain and enriched with Jupiter's liquidation price. */
export async function findPositions(ownerStr: string): Promise<{ positions: OnchainPosition[]; provider: RpcProvider }> {
  const owner = new PublicKey(ownerStr);
  const candidates: { asset: JupAsset; side: Side; collateral: CustodyName; pda: PublicKey }[] = [];
  for (const asset of JUP_ASSETS) {
    candidates.push({ asset, side: "long", collateral: asset, pda: positionPda(owner, asset, asset, "long") });
    for (const stable of ["USDC", "USDT"] as const) candidates.push({ asset, side: "short", collateral: stable, pda: positionPda(owner, asset, stable, "short") });
  }
  const [{ value, provider }, api] = await Promise.all([
    withConnection((c) => c.getMultipleAccountsInfo(candidates.map((x) => x.pda), "confirmed")),
    apiPositions(ownerStr),
  ]);
  const positions: OnchainPosition[] = [];
  value.forEach((acc, i) => {
    if (!acc || !acc.owner.equals(JUP_PERPS_PROGRAM) || acc.data.length < 177) return;
    const d = decodePosition(acc.data);
    if (!(d.sizeUsd > 0) || !d.owner.equals(owner)) return;
    const cand = candidates[i];
    const extra = api.get(cand.pda.toBase58());
    positions.push({
      pubkey: cand.pda.toBase58(),
      owner: ownerStr,
      asset: cand.asset,
      side: cand.side,
      collateralToken: cand.collateral,
      entryPrice: d.price,
      sizeUsd: d.sizeUsd,
      collateralUsd: d.collateralUsd,
      openTime: d.openTime,
      liquidationPrice: n(extra?.liquidationPrice),
      markPrice: n(extra?.markPrice),
      pnlUsd: n(extra?.pnlAfterFeesUsd),
      leverage: n(extra?.leverage) ?? (d.collateralUsd > 0 ? d.sizeUsd / d.collateralUsd : 0),
    });
  });
  return { positions, provider };
}

// ---------- Quote (after-deposit liquidation price) ----------

export interface CollateralQuote {
  liquidationPriceAfter: number;
  leverageAfter: number;
  collateralUsdAfter: number;
  collateralUsdDelta: number;
}

/** Jupiter's own quote for a collateral-only increase: the authoritative post-deposit liquidation price. */
export async function quoteAddCollateral(owner: string, asset: JupAsset, side: Side, amountUsdc: number): Promise<CollateralQuote | null> {
  try {
    const res = await fetch("https://perps-api.jup.ag/v2/positions/increase", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        asset,
        inputToken: "USDC",
        inputTokenAmount: String(Math.round(amountUsdc * 1e6)),
        side,
        maxSlippageBps: "100",
        walletAddress: owner,
        sizeUsdDelta: "0",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const q = ((await res.json()) as { quote?: Record<string, string> }).quote;
    if (!q?.liquidationPriceUsd) return null;
    return {
      liquidationPriceAfter: Number(q.liquidationPriceUsd) / 1e6,
      leverageAfter: Number(q.leverage),
      collateralUsdAfter: Number(q.positionCollateralUsd) / 1e6,
      collateralUsdDelta: Number(q.collateralUsdDelta) / 1e6,
    };
  } catch {
    return null;
  }
}

// ---------- Add-collateral request transaction ----------

export interface AddCollateralInput {
  position: OnchainPosition;
  amountUsdc: number;
  /** Live oracle/mark price of the market asset, for the slippage guard and swap minimum-out. */
  markPrice: number;
  memo?: string;
}

export interface BuiltJupiterTx {
  transaction: string;
  blockhash: string;
  lastValidBlockHeight: number;
  instructions: string[];
  provider: RpcProvider;
  positionRequest: string;
}

/**
 * Unsigned v0 transaction (owner = sole signer, fresh Alchemy blockhash):
 *   1. compute budget
 *   2. Jupiter Perps createIncreasePositionMarketRequest { sizeUsdDelta: 0, collateralTokenDelta, side, priceSlippage, jupiterMinimumOut, counter }
 *   3. optional SPL Memo tagging the request as a PerpPulse Liquidation Shield top-up
 */
export async function buildAddCollateralTx(input: AddCollateralInput): Promise<BuiltJupiterTx> {
  const { position: pos, markPrice } = input;
  const owner = new PublicKey(pos.owner);
  const position = new PublicKey(pos.pubkey);
  const amount = BigInt(Math.round(Math.max(0, input.amountUsdc) * 1e6));
  if (amount < 1_000_000n) throw new Error("Top-up must be at least 1 USDC");
  if (!(markPrice > 0)) throw new Error("No live price for the slippage guard");

  const counter = BigInt(Math.floor(Math.random() * 2 ** 48));
  const request = positionRequestPda(position, counter, "increase");
  const requestAta = getAssociatedTokenAddressSync(USDC, request, true);
  const fundingAccount = getAssociatedTokenAddressSync(USDC, owner);

  // Slippage guard: max fill price for longs, min for shorts (size delta is 0, so this only bounds the oracle).
  const priceSlippage = BigInt(Math.round(markPrice * (pos.side === "long" ? 1.05 : 0.95) * 1e6));
  // Collateral not in USDC (SOL/ETH/BTC for longs, USDT for some shorts) needs a swap minimum-out, 1% slippage.
  const collateralUnitUsd = pos.collateralToken === "USDC" || pos.collateralToken === "USDT" ? 1 : markPrice;
  const minOut =
    pos.collateralToken === "USDC"
      ? null
      : BigInt(Math.floor((Number(amount) / 1e6 / collateralUnitUsd) * 0.99 * 10 ** CUSTODY_DECIMALS[pos.collateralToken]));

  const data = Buffer.alloc(8 + 8 + 8 + 1 + 8 + 9 + 8);
  let o = 0;
  CREATE_INCREASE_MARKET_REQUEST.copy(data, o);
  o += 8;
  data.writeBigUInt64LE(0n, o); // sizeUsdDelta
  o += 8;
  data.writeBigUInt64LE(amount, o); // collateralTokenDelta (USDC, 6 dp)
  o += 8;
  data.writeUInt8(SIDE[pos.side], o);
  o += 1;
  data.writeBigUInt64LE(priceSlippage, o);
  o += 8;
  if (minOut == null) data.writeUInt8(0, o++);
  else {
    data.writeUInt8(1, o++);
    data.writeBigUInt64LE(minOut, o);
    o += 8;
  }
  data.writeBigUInt64LE(counter, o);
  o += 8;

  const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isSigner, isWritable });
  const ix = new TransactionInstruction({
    programId: JUP_PERPS_PROGRAM,
    data: data.subarray(0, o),
    keys: [
      meta(owner, true, true),
      meta(fundingAccount, true),
      meta(PERPETUALS_PDA),
      meta(JLP_POOL),
      meta(position, true),
      meta(request, true),
      meta(requestAta, true),
      meta(CUSTODY[pos.asset]),
      meta(CUSTODY[pos.collateralToken]),
      meta(USDC),
      meta(JUP_PERPS_PROGRAM), // referral: None
      meta(TOKEN_PROGRAM_ID),
      meta(ASSOCIATED_TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
      meta(EVENT_AUTHORITY),
      meta(JUP_PERPS_PROGRAM),
    ],
  });

  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ix];
  const usd = (Number(amount) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const summary = [
    "ComputeBudget: 200k CU limit, 20,000 µlamports/CU priority fee",
    `Jupiter Perps createIncreasePositionMarketRequest: +${usd} USDC collateral, size +$0 on ${pos.asset} ${pos.side.toUpperCase()} (${short(pos.pubkey)})`,
  ];
  if (input.memo) {
    const memo = input.memo.slice(0, 300);
    ixs.push(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [meta(owner, false, true)], data: Buffer.from(memo, "utf8") }));
    summary.push(`Memo: "${memo}"`);
  }

  const { value, provider } = await withConnection((c) => c.getLatestBlockhash("confirmed"));
  const message = new TransactionMessage({ payerKey: owner, recentBlockhash: value.blockhash, instructions: ixs }).compileToV0Message();
  return {
    transaction: Buffer.from(new VersionedTransaction(message).serialize()).toString("base64"),
    blockhash: value.blockhash,
    lastValidBlockHeight: value.lastValidBlockHeight,
    instructions: summary,
    provider,
    positionRequest: request.toBase58(),
  };
}

const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;

/**
 * Collateral to add so the liquidation price sits `buffer` away from the mark.
 * Liquidation moves 1:1 with collateral per unit of size, so the gap is closed
 * linearly; Jupiter's quote then confirms the exact post-deposit price.
 */
export function topUpForBuffer(pos: OnchainPosition, mark: number, buffer: number): number {
  if (pos.liquidationPrice == null || !(mark > 0) || !(pos.entryPrice > 0)) return 0;
  const sizeTokens = pos.sizeUsd / pos.entryPrice;
  const target = pos.side === "long" ? mark * (1 - buffer) : mark * (1 + buffer);
  const gap = pos.side === "long" ? pos.liquidationPrice - target : target - pos.liquidationPrice;
  return Math.max(0, Math.ceil(gap * sizeTokens * 100) / 100);
}

// ---------- Auto-deleverage (partial close, collateral kept) ----------

/** Close fee (6 bps) + typical price-impact fee (1 bp) on the size cut, before Jupiter's exact quote. */
const EST_DECREASE_FEE_RATE = 0.0007;
/** Fallback maintenance + close-fee ratio when Jupiter's liquidation price is unavailable (500x → 0.2%, + 0.06%). */
const FALLBACK_LIQ_RATIO = 0.0026;
/** Smallest size Jupiter keeps open after a partial close; below this, close the position instead. */
export const MIN_REMAINING_SIZE_USD = 20;

export interface DeleverageEstimate {
  cutUsd: number;
  sizeUsdAfter: number;
  collateralUsdAfter: number;
  liquidationPriceAfter: number | null;
  leverageAfter: number;
  distancePctAfter: number | null;
  /** Share of PnL realised by the cut (negative = loss taken from collateral). */
  realizedPnlUsd: number;
  feesUsd: number;
  source: "perppulse-estimate" | "jupiter-fees";
}

const dirOf = (side: Side) => (side === "long" ? 1 : -1);

/**
 * Ratio r of size that sits between collateral and liquidation (maintenance margin + close fee),
 * calibrated from Jupiter's own liquidation price: liq = entry × (1 − dir × (collateral − r·size) / size).
 */
function liqRatio(pos: OnchainPosition): number {
  if (pos.liquidationPrice == null || !(pos.entryPrice > 0) || !(pos.sizeUsd > 0)) return FALLBACK_LIQ_RATIO;
  const d = (dirOf(pos.side) * (pos.entryPrice - pos.liquidationPrice)) / pos.entryPrice;
  const r = (pos.collateralUsd - pos.sizeUsd * d) / pos.sizeUsd;
  return Number.isFinite(r) && r >= 0 && r < 0.05 ? r : FALLBACK_LIQ_RATIO;
}

/**
 * State after cutting `cutUsd` of size with collateralUsdDelta = 0:
 * the cut realises its share of PnL; a loss (and fees) is paid from collateral, a net profit is paid out.
 * Entry price is unchanged, so the liquidation price follows from the new collateral/size ratio.
 */
export function estimateDeleverage(pos: OnchainPosition, mark: number, cutUsd: number, feesUsd?: number): DeleverageEstimate {
  const dir = dirOf(pos.side);
  const cut = Math.min(Math.max(0, cutUsd), pos.sizeUsd);
  const pnl = (dir * (mark - pos.entryPrice) * pos.sizeUsd) / pos.entryPrice;
  const realized = cut > 0 ? (pnl * cut) / pos.sizeUsd : 0;
  const fees = feesUsd ?? cut * EST_DECREASE_FEE_RATE;
  const sizeAfter = pos.sizeUsd - cut;
  const collateralAfter = pos.collateralUsd + Math.min(0, realized - fees);
  const r = liqRatio(pos);
  const liq = sizeAfter > 0 && collateralAfter > r * sizeAfter ? pos.entryPrice * (1 - (dir * (collateralAfter - r * sizeAfter)) / sizeAfter) : null;
  return {
    cutUsd: cut,
    sizeUsdAfter: sizeAfter,
    collateralUsdAfter: collateralAfter,
    liquidationPriceAfter: liq != null && liq > 0 ? liq : liq != null ? 0 : null,
    leverageAfter: collateralAfter > 0 ? sizeAfter / collateralAfter : Infinity,
    distancePctAfter: liq != null && mark > 0 ? Math.max(0, dir * (mark - liq)) / mark : null,
    realizedPnlUsd: realized,
    feesUsd: fees,
    source: feesUsd != null ? "jupiter-fees" : "perppulse-estimate",
  };
}

/**
 * Smallest size cut (USD, rounded up to the cent) that leaves liquidation `buffer` away from the mark.
 * Distance grows monotonically with the cut while equity is positive, so bisection converges.
 * Returns 0 when already safe and null when even a near-full close cannot reach the buffer.
 */
export function cutForBuffer(pos: OnchainPosition, mark: number, buffer: number): number | null {
  if (!(mark > 0) || !(pos.sizeUsd > 0)) return null;
  const dist = (c: number) => estimateDeleverage(pos, mark, c).distancePctAfter ?? -1;
  if (dist(0) >= buffer) return 0;
  const hi0 = pos.sizeUsd - MIN_REMAINING_SIZE_USD;
  if (!(hi0 > 0) || dist(hi0) < buffer) return null;
  let lo = 0;
  let hi = hi0;
  for (let i = 0; i < 60 && hi - lo > 0.005; i++) {
    const mid = (lo + hi) / 2;
    if (dist(mid) >= buffer) hi = mid;
    else lo = mid;
  }
  return Math.min(hi0, Math.ceil(hi * 100) / 100);
}

/** Jupiter's quoted fees for a size cut (close + price impact + outstanding borrow). Advisory: null on failure. */
export async function quoteDecreaseFees(positionPubkey: string, cutUsd: number): Promise<number | null> {
  try {
    const res = await fetch("https://perps-api.jup.ag/v2/positions/decrease", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        positionPubkey,
        receiveToken: "USDC",
        sizeUsdDelta: String(Math.round(cutUsd * 1e6)),
        collateralUsdDelta: "0",
        maxSlippageBps: "100",
        entirePosition: false,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const q = ((await res.json()) as { quote?: { totalFeeUsd?: string } }).quote;
    const fee = Number(q?.totalFeeUsd);
    return Number.isFinite(fee) && fee >= 0 ? fee / 1e6 : null;
  } catch {
    return null;
  }
}

/** Collateral mint of a custody account (bytes 40..72: after discriminator + pool). */
const mintCache = new Map<string, PublicKey>();
async function custodyMint(name: CustodyName): Promise<PublicKey> {
  if (name === "USDC") return USDC;
  const hit = mintCache.get(name);
  if (hit) return hit;
  const { value } = await withConnection((c) => c.getAccountInfo(CUSTODY[name]));
  if (!value || value.data.length < 72) throw new Error(`Could not read the ${name} custody account`);
  const mint = new PublicKey(value.data.subarray(40, 72));
  mintCache.set(name, mint);
  return mint;
}

export interface DeleverageInput {
  position: OnchainPosition;
  cutUsd: number;
  /** Live mark price, for the slippage guard (min fill for long decreases, max for shorts). */
  markPrice: number;
  memo?: string;
}

/**
 * Unsigned v0 transaction (owner = sole signer, fresh Alchemy blockhash):
 *   1. compute budget
 *   2. Associated Token: create the receiving account for the collateral mint if missing (idempotent)
 *   3. Jupiter Perps createDecreasePositionMarketRequest { collateralUsdDelta: 0, sizeUsdDelta: cut, priceSlippage, jupiterMinimumOut: None, entirePosition: None, counter }
 *   4. optional SPL Memo
 * Any proceeds are paid in the position's collateral token, so no swap minimum-out is needed.
 */
export async function buildDeleverageTx(input: DeleverageInput): Promise<BuiltJupiterTx> {
  const { position: pos, markPrice } = input;
  const owner = new PublicKey(pos.owner);
  const position = new PublicKey(pos.pubkey);
  const cut = BigInt(Math.round(Math.max(0, input.cutUsd) * 1e6));
  if (cut < 1_000_000n) throw new Error("Size cut must be at least $1");
  if (Number(cut) / 1e6 > pos.sizeUsd - MIN_REMAINING_SIZE_USD) throw new Error("That cut closes almost the whole position. Close it on Jupiter instead.");
  if (!(markPrice > 0)) throw new Error("No live price for the slippage guard");

  const mint = await custodyMint(pos.collateralToken);
  const counter = BigInt(Math.floor(Math.random() * 2 ** 48));
  const request = positionRequestPda(position, counter, "decrease");
  const requestAta = getAssociatedTokenAddressSync(mint, request, true);
  const receiving = getAssociatedTokenAddressSync(mint, owner);
  // Closing a long sells: accept no worse than −5%. Closing a short buys: no worse than +5%.
  const priceSlippage = BigInt(Math.round(markPrice * (pos.side === "long" ? 0.95 : 1.05) * 1e6));

  const data = Buffer.alloc(8 + 8 + 8 + 8 + 1 + 1 + 8);
  let o = 0;
  CREATE_DECREASE_MARKET_REQUEST.copy(data, o);
  o += 8;
  data.writeBigUInt64LE(0n, o); // collateralUsdDelta: keep collateral in the position
  o += 8;
  data.writeBigUInt64LE(cut, o); // sizeUsdDelta
  o += 8;
  data.writeBigUInt64LE(priceSlippage, o);
  o += 8;
  data.writeUInt8(0, o++); // jupiterMinimumOut: None (proceeds in the collateral token, no swap)
  data.writeUInt8(0, o++); // entirePosition: None
  data.writeBigUInt64LE(counter, o);

  const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isSigner, isWritable });
  const createReceiving = new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [meta(owner, true, true), meta(receiving, true), meta(owner), meta(mint), meta(SystemProgram.programId), meta(TOKEN_PROGRAM_ID)],
    data: Buffer.from([1]),
  });
  const ix = new TransactionInstruction({
    programId: JUP_PERPS_PROGRAM,
    data,
    keys: [
      meta(owner, true, true),
      meta(receiving, true),
      meta(PERPETUALS_PDA),
      meta(JLP_POOL),
      meta(position),
      meta(request, true),
      meta(requestAta, true),
      meta(CUSTODY[pos.asset]),
      meta(CUSTODY[pos.collateralToken]),
      meta(mint),
      meta(JUP_PERPS_PROGRAM), // referral: None
      meta(TOKEN_PROGRAM_ID),
      meta(ASSOCIATED_TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
      meta(EVENT_AUTHORITY),
      meta(JUP_PERPS_PROGRAM),
    ],
  });

  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), createReceiving, ix];
  const usd = (Number(cut) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const summary = [
    "ComputeBudget: 200k CU limit, 20,000 µlamports/CU priority fee",
    `Associated Token: create your ${pos.collateralToken} receiving account if missing (idempotent)`,
    `Jupiter Perps createDecreasePositionMarketRequest: size −$${usd}, collateral withdrawn $0 on ${pos.asset} ${pos.side.toUpperCase()} (${short(pos.pubkey)}), ${pos.side === "long" ? "min" : "max"} fill $${(Number(priceSlippage) / 1e6).toFixed(4)}`,
  ];
  if (input.memo) {
    const memo = input.memo.slice(0, 300);
    ixs.push(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [meta(owner, false, true)], data: Buffer.from(memo, "utf8") }));
    summary.push(`Memo: "${memo}"`);
  }

  const { value, provider } = await withConnection((c) => c.getLatestBlockhash("confirmed"));
  const message = new TransactionMessage({ payerKey: owner, recentBlockhash: value.blockhash, instructions: ixs }).compileToV0Message();
  return {
    transaction: Buffer.from(new VersionedTransaction(message).serialize()).toString("base64"),
    blockhash: value.blockhash,
    lastValidBlockHeight: value.lastValidBlockHeight,
    instructions: summary,
    provider,
    positionRequest: request.toBase58(),
  };
}
