import "server-only";
import type { JupiterPosition, NetworkStatus, RpcProvider, WalletBalances } from "./types";

const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

interface Endpoint {
  url: string;
  provider: RpcProvider;
}

/**
 * Ordered RPC endpoints: Alchemy first, then a custom public URL, then the
 * Solana Foundation endpoint. URLs stay on the server (the Alchemy URL embeds the key).
 */
function isAlchemyHost(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".alchemy.com");
  } catch {
    return false;
  }
}

export function rpcEndpoints(): Endpoint[] {
  const list: Endpoint[] = [];
  const alchemy = process.env.ALCHEMY_SOLANA_RPC_URL?.trim();
  const custom = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim();
  if (alchemy) list.push({ url: alchemy, provider: "alchemy" });
  // NEXT_PUBLIC_SOLANA_RPC_URL may hold the same Alchemy endpoint; label it by host so the status bar stays truthful.
  if (custom && custom !== alchemy) list.push({ url: custom, provider: isAlchemyHost(custom) ? "alchemy" : "custom" });
  list.push({ url: PUBLIC_RPC, provider: "public" });
  return list;
}

async function call<T>(ep: Endpoint, method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(ep.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result as T;
}

/** Runs `fn` against each endpoint in order until one succeeds. */
async function withFallback<T>(fn: (ep: Endpoint) => Promise<T>): Promise<{ value: T; provider: RpcProvider }> {
  let last: unknown;
  for (const ep of rpcEndpoints()) {
    try {
      return { value: await fn(ep), provider: ep.provider };
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error("All Solana RPC endpoints failed");
}

interface PerfSample {
  numTransactions: number;
  numNonVoteTransactions?: number;
  samplePeriodSecs: number;
}

interface EpochInfo {
  epoch: number;
  slotIndex: number;
  slotsInEpoch: number;
  blockHeight: number;
  absoluteSlot: number;
}

export async function getNetworkStatus(): Promise<NetworkStatus> {
  const checkedAt = Date.now();
  try {
    const { value, provider } = await withFallback(async (ep) => {
      const t0 = performance.now();
      const slot = await call<number>(ep, "getSlot", [{ commitment: "confirmed" }]);
      const latencyMs = Math.round(performance.now() - t0);
      const [epoch, samples] = await Promise.all([
        call<EpochInfo>(ep, "getEpochInfo", [{ commitment: "confirmed" }]),
        call<PerfSample[]>(ep, "getRecentPerformanceSamples", [5]).catch(() => [] as PerfSample[]),
      ]);
      return { slot, latencyMs, epoch, samples };
    });
    const secs = value.samples.reduce((s, x) => s + x.samplePeriodSecs, 0);
    const txs = value.samples.reduce((s, x) => s + x.numTransactions, 0);
    const nonVote = value.samples.reduce((s, x) => s + (x.numNonVoteTransactions ?? 0), 0);
    return {
      ok: true,
      provider,
      slot: value.slot,
      blockHeight: value.epoch.blockHeight,
      epoch: value.epoch.epoch,
      epochProgress: value.epoch.slotIndex / value.epoch.slotsInEpoch,
      tps: secs > 0 ? txs / secs : null,
      nonVoteTps: secs > 0 && nonVote > 0 ? nonVote / secs : null,
      latencyMs: value.latencyMs,
      checkedAt,
    };
  } catch {
    return {
      ok: false,
      provider: null,
      slot: null,
      blockHeight: null,
      epoch: null,
      epochProgress: null,
      tps: null,
      nonVoteTps: null,
      latencyMs: null,
      checkedAt,
    };
  }
}

export function isSolanaAddress(address: string): boolean {
  return BASE58.test(address);
}

interface ParsedTokenAccount {
  account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } };
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

const JUP_MARKET_BY_MINT: Record<string, string> = {
  So11111111111111111111111111111111111111112: "SOL-PERP",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH-PERP",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC-PERP",
};

/**
 * Open Jupiter Perps positions for a wallet (read-only public API).
 * Fields are parsed defensively; anything missing is reported as null.
 */
async function getJupiterPositions(address: string): Promise<JupiterPosition[] | null> {
  try {
    const res = await fetch(`https://perps-api.jup.ag/v1/positions?walletAddress=${address}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { dataList?: Record<string, unknown>[] };
    return (json.dataList ?? []).map((p) => {
      const mint = String(p.marketMint ?? p.custody ?? "");
      return {
        market: JUP_MARKET_BY_MINT[mint] ?? (typeof p.market === "string" ? p.market : "PERP"),
        side: String(p.side ?? "").toLowerCase() === "short" ? "short" : "long",
        sizeUsd: num(p.sizeUsd ?? p.size),
        collateralUsd: num(p.collateralUsd ?? p.collateral),
        entryPrice: num(p.entryPrice),
        markPrice: num(p.markPrice),
        liquidationPrice: num(p.liquidationPrice),
        leverage: num(p.leverage),
        pnlUsd: num(p.pnlAfterFeesUsd ?? p.pnlAfterFees ?? p.pnl),
      };
    });
  } catch {
    return null;
  }
}

/** Read-only SOL + USDC balance and Jupiter Perps position lookup. No signing, no wallet connection. */
export async function getWalletBalances(address: string): Promise<WalletBalances> {
  const positionsP = getJupiterPositions(address);
  const { value, provider } = await withFallback(async (ep) => {
    const [lamports, tokens] = await Promise.all([
      call<{ value: number }>(ep, "getBalance", [address, { commitment: "confirmed" }]),
      call<{ value: ParsedTokenAccount[] }>(ep, "getTokenAccountsByOwner", [
        address,
        { mint: USDC_MINT },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ]),
    ]);
    const usdc = tokens.value.reduce((s, a) => s + (a.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0);
    return { sol: lamports.value / 1e9, usdc };
  });
  return { address, ...value, provider, jupiterPositions: await positionsP };
}

/** web3.js Connection over the same Alchemy-first endpoint chain. */
export async function withConnection<T>(fn: (c: import("@solana/web3.js").Connection, provider: RpcProvider) => Promise<T>): Promise<{ value: T; provider: RpcProvider }> {
  const { Connection } = await import("@solana/web3.js");
  let last: unknown;
  for (const ep of rpcEndpoints()) {
    try {
      return { value: await fn(new Connection(ep.url, { commitment: "confirmed", disableRetryOnRateLimit: true }), ep.provider), provider: ep.provider };
    } catch (err) {
      last = err;
    }
  }
  throw last instanceof Error ? last : new Error("All Solana RPC endpoints failed");
}
