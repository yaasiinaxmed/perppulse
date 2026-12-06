import "server-only";
import {
  buildAddCollateralTx,
  buildDeleverageTx,
  cutForBuffer,
  estimateDeleverage,
  findPositions,
  isJupAsset,
  quoteAddCollateral,
  quoteDecreaseFees,
  topUpForBuffer,
  type OnchainPosition,
} from "./jupiter-perps";
import { getMarkets } from "./perps-data";
import { buildPreviewTx, parseKey } from "./shield-tx";
import type { Market, MarketSymbol, RpcProvider } from "./types";

import { MIN_CUT_USD, MIN_TOPUP_USDC, type RescueAfter, type RescueMode } from "./shield-types";

/**
 * MIN_TOPUP_USDC: Jupiter rejects tiny collateral deposits (≈ $6 minimum); PerpPulse rounds top-ups up to it.
 * MIN_CUT_USD: smallest size cut PerpPulse builds (below it the fee is not worth it).
 * RescueAfter.source says where an "after" number comes from: Jupiter's quote, Jupiter's fees + PerpPulse liquidation math, or PerpPulse math only.
 */
export { MIN_CUT_USD, MIN_TOPUP_USDC };
export type { RescueAfter, RescueMode };
export const DEFAULT_BUFFER = 0.15;
const TOPUP_FEE_CUSHION = 0.002;

export interface PositionView extends OnchainPosition {
  mark: number | null;
  /** |mark − liq| / mark, from Jupiter's liquidation price. */
  distancePct: number | null;
  buffer: number;
  /** USDC needed to put liquidation `buffer` away from the mark (0 = already safe). */
  suggestedTopUp: number;
  /** Size cut (USD) that puts liquidation `buffer` away; 0 = already safe, null = cannot reach it without closing. */
  suggestedCutUsd: number | null;
  /** PerpPulse estimates for each rescue at the suggested amount. */
  topUpAfter: RescueAfter | null;
  deleverageAfter: RescueAfter | null;
}

const distance = (mark: number | null, liq: number | null) => (mark && liq != null ? Math.abs(mark - liq) / mark : null);

/** Top-up moves liquidation 1:1 with collateral per token of size. */
function estimateTopUp(p: OnchainPosition, mark: number | null, amountUsdc: number): RescueAfter | null {
  if (p.liquidationPrice == null || !(p.entryPrice > 0) || !(amountUsdc > 0)) return null;
  const sizeTokens = p.sizeUsd / p.entryPrice;
  const liq = p.side === "long" ? p.liquidationPrice - amountUsdc / sizeTokens : p.liquidationPrice + amountUsdc / sizeTokens;
  const collateral = p.collateralUsd + amountUsdc;
  return {
    liquidationPriceAfter: Math.max(0, liq),
    distancePct: distance(mark, Math.max(0, liq)),
    leverageAfter: p.sizeUsd / collateral,
    collateralUsdAfter: collateral,
    sizeUsdAfter: p.sizeUsd,
    source: "perppulse-estimate",
  };
}

function deleverageAfter(p: OnchainPosition, mark: number, cutUsd: number, fees?: number | null): RescueAfter {
  const e = estimateDeleverage(p, mark, cutUsd, fees ?? undefined);
  return {
    liquidationPriceAfter: e.liquidationPriceAfter,
    distancePct: e.distancePctAfter,
    leverageAfter: e.leverageAfter,
    collateralUsdAfter: e.collateralUsdAfter,
    sizeUsdAfter: e.sizeUsdAfter,
    source: e.source,
  };
}

export function viewPosition(p: OnchainPosition, markets: Market[], buffer: number): PositionView {
  const m = markets.find((x) => x.symbol === p.asset);
  const mark = p.markPrice ?? m?.markPrice ?? null;
  // +0.2 pt cushion: Jupiter takes its deposit fees out of the collateral, so an exact-gap top-up lands just short (≈14.9%).
  const raw = mark ? topUpForBuffer(p, mark, buffer + TOPUP_FEE_CUSHION) : 0;
  const suggestedTopUp = raw > 0 ? Math.max(MIN_TOPUP_USDC, raw) : 0;
  const rawCut = mark ? cutForBuffer(p, mark, buffer) : null;
  const suggestedCutUsd = rawCut == null ? null : rawCut > 0 ? Math.max(MIN_CUT_USD, rawCut) : 0;
  return {
    ...p,
    mark,
    distancePct: distance(mark, p.liquidationPrice),
    buffer,
    suggestedTopUp,
    suggestedCutUsd,
    topUpAfter: suggestedTopUp > 0 ? estimateTopUp(p, mark, suggestedTopUp) : null,
    deleverageAfter: mark && suggestedCutUsd ? deleverageAfter(p, mark, suggestedCutUsd) : null,
  };
}

export async function walletPositions(owner: string, buffer: number): Promise<{ positions: PositionView[]; provider: RpcProvider }> {
  parseKey(owner, "wallet");
  const [{ positions, provider }, { markets }] = await Promise.all([findPositions(owner), getMarkets()]);
  return { positions: positions.map((p) => viewPosition(p, markets, buffer)), provider };
}

/** One position for an owner: an exact pubkey, else market + side, else the riskiest open position. */
export async function rescueTarget(
  owner: string,
  buffer: number,
  opts: { positionPubkey?: string | null; market?: MarketSymbol | null; side?: "long" | "short" | null } = {},
): Promise<{ position: PositionView | null; provider: RpcProvider }> {
  const { positions, provider } = await walletPositions(owner, buffer);
  const match = opts.positionPubkey
    ? positions.find((p) => p.pubkey === opts.positionPubkey)
    : opts.market
      ? positions.find((p) => p.asset === opts.market && (!opts.side || p.side === opts.side))
      : [...positions].sort((a, b) => (a.distancePct ?? 1) - (b.distancePct ?? 1))[0];
  return { position: match ?? null, provider };
}

/** Jupiter's exact post-rescue numbers where it quotes them; PerpPulse's calibrated estimate otherwise. */
export async function quoteRescue(owner: string, p: PositionView, mode: RescueMode, amount: number): Promise<RescueAfter | null> {
  if (!p.mark || !(amount > 0)) return null;
  if (mode === "deleverage") return deleverageAfter(p, p.mark, amount, await quoteDecreaseFees(p.pubkey, amount));
  const q = await quoteAddCollateral(owner, p.asset, p.side, amount);
  if (!q) return estimateTopUp(p, p.mark, amount);
  return {
    liquidationPriceAfter: q.liquidationPriceAfter,
    distancePct: distance(p.mark, q.liquidationPriceAfter),
    leverageAfter: q.leverageAfter,
    collateralUsdAfter: q.collateralUsdAfter,
    sizeUsdAfter: p.sizeUsd,
    source: "jupiter-quote",
  };
}

export interface ShieldRequest {
  account: string;
  market: MarketSymbol;
  side: "LONG" | "SHORT";
  /** Exact position account; otherwise the first open position for market + side. */
  positionPubkey?: string | null;
  mode: RescueMode;
  /** Top-up: USDC. Deleverage: size cut in USD. "auto" = the amount that restores `buffer`. */
  amount: number | "auto";
  buffer: number;
}

export interface ShieldResult {
  mode: "jupiter" | "preview";
  rescue: RescueMode;
  transaction: string;
  blockhash: string;
  instructions: string[];
  provider: RpcProvider;
  message: string;
  position: PositionView | null;
  /** USDC the wallet pays in (0 for a deleverage). */
  amountUsdc: number;
  /** Size removed (0 for a top-up). */
  cutUsd: number;
  before: { liquidationPrice: number | null; distancePct: number | null; leverage: number; sizeUsd: number; collateralUsd: number } | null;
  after: RescueAfter | null;
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const pct = (n: number | null) => (n == null ? "n/a" : `${(n * 100).toFixed(1)}%`);

/**
 * Builds the rescue transaction for `account`:
 *  - open Jupiter Perps position + mode "topup" → real add-collateral request (size unchanged)
 *  - open Jupiter Perps position + mode "deleverage" → real partial-close request (collateral kept)
 *  - no position → simulation preview (memo + 0-lamport self-transfer), clearly flagged
 */
export async function buildShield(req: ShieldRequest): Promise<ShieldResult> {
  parseKey(req.account, "account");
  const { markets } = await getMarkets();
  const market = markets.find((m) => m.symbol === req.market);
  const side = req.side === "LONG" ? "long" : "short";

  let position: PositionView | null = null;
  let provider: RpcProvider | null = null;
  if (isJupAsset(req.market) || req.positionPubkey) {
    const found = await findPositions(req.account);
    provider = found.provider;
    const match = req.positionPubkey
      ? found.positions.find((p) => p.pubkey === req.positionPubkey)
      : found.positions.find((p) => p.asset === req.market && p.side === side);
    if (match) position = viewPosition(match, markets, req.buffer);
  }

  if (!position) {
    const memo = `PerpPulse Liquidation Shield preview | ${req.market}-PERP ${req.side} | no open Jupiter Perps position for this wallet`;
    const built = await buildPreviewTx(req.account, memo);
    return {
      mode: "preview",
      rescue: req.mode,
      ...built,
      provider: provider ?? built.provider,
      message: `No active on-chain Jupiter Perps ${req.market} ${req.side} position for this wallet. Simulation Preview only: a memo checked on Alchemy, never sent to your wallet, no funds moved.`,
      position: null,
      amountUsdc: 0,
      cutUsd: 0,
      before: null,
      after: null,
    };
  }

  const mark = position.mark ?? market?.markPrice ?? 0;
  const sideLabel = position.side.toUpperCase();
  const before = {
    liquidationPrice: position.liquidationPrice,
    distancePct: position.distancePct,
    leverage: position.leverage,
    sizeUsd: position.sizeUsd,
    collateralUsd: position.collateralUsd,
  };
  const safeMsg = `Liquidation is already ${pct(position.distancePct)} away (≥ ${(req.buffer * 100).toFixed(0)}% buffer). Enter a custom amount to go further.`;

  if (req.mode === "deleverage") {
    if (req.amount === "auto" && position.suggestedCutUsd == null) {
      throw new Error(`Even a near-full cut cannot reach a ${(req.buffer * 100).toFixed(0)}% buffer: equity is too thin. Add collateral or close the position.`);
    }
    const requested = req.amount === "auto" ? (position.suggestedCutUsd ?? 0) : req.amount;
    if (!(requested > 0)) throw new Error(safeMsg);
    const cutUsd = Math.max(MIN_CUT_USD, Math.ceil(requested * 100) / 100);
    const [built, after] = await Promise.all([
      buildDeleverageTx({
        position,
        cutUsd,
        markPrice: mark,
        memo: `PerpPulse Liquidation Shield | ${position.asset}-PERP ${sideLabel} | auto-deleverage −${cutUsd.toFixed(2)} USD size | target buffer ${(req.buffer * 100).toFixed(0)}%`,
      }),
      quoteRescue(req.account, position, "deleverage", cutUsd),
    ]);
    return {
      mode: "jupiter",
      rescue: "deleverage",
      transaction: built.transaction,
      blockhash: built.blockhash,
      instructions: built.instructions,
      provider: built.provider,
      message:
        `Cut ${usd(cutUsd)} of size from your Jupiter Perps ${position.asset} ${sideLabel} and keep the collateral in the position. No USDC needed.` +
        (after && position.liquidationPrice != null && after.liquidationPriceAfter != null
          ? ` Estimated liquidation ${usd(position.liquidationPrice)} → ${usd(after.liquidationPriceAfter)} (${pct(after.distancePct)} away).`
          : ""),
      position,
      amountUsdc: 0,
      cutUsd,
      before,
      after,
    };
  }

  const requested = req.amount === "auto" ? position.suggestedTopUp : req.amount;
  if (!(requested > 0)) throw new Error(safeMsg);
  const amountUsdc = Math.max(MIN_TOPUP_USDC, Math.ceil(requested * 100) / 100);
  const [built, after] = await Promise.all([
    buildAddCollateralTx({
      position,
      amountUsdc,
      markPrice: mark,
      memo: `PerpPulse Liquidation Shield | ${position.asset}-PERP ${sideLabel} | +${amountUsdc.toFixed(2)} USDC collateral | target buffer ${(req.buffer * 100).toFixed(0)}%`,
    }),
    quoteRescue(req.account, position, "topup", amountUsdc),
  ]);
  return {
    mode: "jupiter",
    rescue: "topup",
    transaction: built.transaction,
    blockhash: built.blockhash,
    instructions: built.instructions,
    provider: built.provider,
    message:
      `Add ${usd(amountUsdc)} USDC collateral to your Jupiter Perps ${position.asset} ${sideLabel} (size unchanged).` +
      (after?.liquidationPriceAfter != null && position.liquidationPrice != null
        ? ` Liquidation moves ${usd(position.liquidationPrice)} → ${usd(after.liquidationPriceAfter)} (${pct(after.distancePct)} away).`
        : ""),
    position,
    amountUsdc,
    cutUsd: 0,
    before,
    after,
  };
}
