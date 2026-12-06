/** Client-safe shapes returned by /api/jupiter/positions and /api/actions/hedge (mirrors lib/shield-exec). */

export type RescueMode = "topup" | "deleverage";
export type AfterSource = "jupiter-quote" | "jupiter-fees" | "perppulse-estimate";

export interface RescueAfter {
  liquidationPriceAfter: number | null;
  distancePct: number | null;
  leverageAfter: number;
  collateralUsdAfter: number;
  sizeUsdAfter: number;
  source: AfterSource;
}

export interface ShieldPosition {
  pubkey: string;
  owner: string;
  asset: "SOL" | "ETH" | "BTC";
  side: "long" | "short";
  collateralToken: string;
  entryPrice: number;
  sizeUsd: number;
  collateralUsd: number;
  leverage: number;
  liquidationPrice: number | null;
  mark: number | null;
  distancePct: number | null;
  pnlUsd: number | null;
  buffer: number;
  suggestedTopUp: number;
  suggestedCutUsd: number | null;
  topUpAfter: RescueAfter | null;
  deleverageAfter: RescueAfter | null;
}

export interface BuiltRescue {
  transaction: string;
  message: string;
  mode: "jupiter" | "preview";
  rescue: RescueMode;
  instructions: string[];
  blockhash: string;
  provider: string;
  amountUsdc: number;
  cutUsd: number;
  before: { liquidationPrice: number | null; distancePct: number | null; leverage: number; sizeUsd: number; collateralUsd: number } | null;
  after: RescueAfter | null;
}

export const MIN_TOPUP_USDC = 10;
export const MIN_CUT_USD = 10;

export const SOURCE_LABEL: Record<AfterSource, string> = {
  "jupiter-quote": "Jupiter quote",
  "jupiter-fees": "Jupiter fees · PerpPulse liq. estimate",
  "perppulse-estimate": "PerpPulse estimate",
};

/** dial.to wrapper for a Solana Action URL, so it opens as a Blink anywhere. */
export const blinkUrl = (actionUrl: string) => `https://dial.to/?action=${encodeURIComponent(`solana-action:${actionUrl}`)}`;

/** Action URL carrying live rescue math for one owner's position. */
export const rescueActionUrl = (origin: string, owner: string, position: string | null, buffer: number) =>
  `${origin}/api/actions/hedge?${new URLSearchParams({ owner, ...(position ? { position } : {}), buffer: String(+buffer.toFixed(4)) }).toString()}`;
