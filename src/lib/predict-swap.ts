import "server-only";
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
} from "@solana/web3.js";
import { poolFromChain, quoteTrade, type Outcome, type TradeQuote } from "./pm-amm";
import { PM_AMM_PROGRAM, poolFromAccount, SWAP_FEE_BPS, USDC, type RawMarketAccount } from "./predictions-data";
import { MEMO_PROGRAM_ID, parseKey } from "./shield-tx";
import { withConnection } from "./solana";
import type { OnchainPool, RpcProvider } from "./types";

const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export const MIN_SWAP_USDC = 1;
export const MAX_SWAP_USDC = 10_000;

const ata = (owner: PublicKey, mint: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

/** Associated Token Account "CreateIdempotent": a no-op when the account already exists. */
function createAtaIdempotent(payer: PublicKey, owner: PublicKey, mint: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata(owner, mint), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

export interface PredictSwapRequest {
  account: string;
  market: string;
  side: Outcome;
  amountUsdc: number;
  /** Max acceptable shortfall vs the quoted shares, in bps (default 100 = 1%). */
  slippageBps?: number;
}

export interface PredictSwapResult {
  transaction: string;
  blockhash: string;
  instructions: string[];
  provider: RpcProvider;
  market: string;
  question: string;
  side: Outcome;
  amountUsdc: number;
  quote: TradeQuote;
  minSharesOut: number;
  pool: OnchainPool;
  usdcBalance: number | null;
  message: string;
}

/**
 * Builds a real PREDICT pm-AMM `swap` (usdcToYes / usdcToNo) for `account` to sign:
 * compute budget → idempotent YES/NO token accounts → swap with a min-output guard
 * priced off the freshly read on-chain pool → memo tagging the trade as PerpPulse-routed.
 */
export async function buildPredictSwap(req: PredictSwapRequest): Promise<PredictSwapResult> {
  const signer = parseKey(req.account, "account");
  const market = parseKey(req.market, "market");
  const side: Outcome = req.side === "NO" ? "NO" : "YES";
  const amountUsdc = Math.floor(req.amountUsdc * 1e6) / 1e6;
  if (!(amountUsdc >= MIN_SWAP_USDC) || amountUsdc > MAX_SWAP_USDC) {
    throw new Error(`Amount must be between ${MIN_SWAP_USDC} and ${MAX_SWAP_USDC.toLocaleString()} USDC`);
  }
  const slippageBps = Math.min(1_000, Math.max(10, Math.round(req.slippageBps ?? 100)));

  const [sdk, math] = await Promise.all([import("@pm-amm/sdk"), import("@pm-amm/sdk/math")]);
  const programId = new PublicKey(PM_AMM_PROGRAM);
  const usdcMint = new PublicKey(USDC);

  const { value, provider } = await withConnection(async (c: Connection) => {
    const client = sdk.PmAmmClient.readOnly(c, programId, usdcMint);
    const account = (await client.program.account.market.fetch(market)) as unknown as RawMarketAccount;
    const [bh, usdcBal] = await Promise.all([
      c.getLatestBlockhash("confirmed"),
      c.getTokenAccountBalance(ata(signer, usdcMint)).then((b) => b.value.uiAmount).catch(() => null),
    ]);
    const creatorAta = account.authority.equals(signer) ? null : ata(account.authority, usdcMint);
    const creatorExists = creatorAta ? (await c.getAccountInfo(creatorAta)) != null : true;
    return { client, account, bh, usdcBal, creatorAta, creatorExists };
  });
  const { client, account, bh, usdcBal, creatorAta, creatorExists } = value;

  const pool = poolFromAccount(market.toBase58(), account, math);
  if (!pool) throw new Error("This market has no liquidity yet, so there is nothing to swap against.");
  if (pool.resolved) throw new Error("This market has ended or resolved. Swaps are closed.");

  const quote = quoteTrade(poolFromChain(pool), side, amountUsdc, SWAP_FEE_BPS);
  if (!(quote.sharesOut > 0)) throw new Error("The pool could not quote this size.");
  const minSharesOut = quote.sharesOut * (1 - slippageBps / 10_000);

  const yesMint = sdk.deriveYesMint(programId, market);
  const noMint = sdk.deriveNoMint(programId, market);
  const swapIx = await sdk.buildSwap(client.ctx, {
    signer,
    market,
    direction: side === "YES" ? "usdcToYes" : "usdcToNo",
    amountIn: Math.round(amountUsdc * 1e6),
    minOutput: Math.floor(minSharesOut * 1e6),
    creatorAuthority: account.authority,
  });
  const question = sdk.decodeName(account.name).replace(/[​-‍﻿]/g, "").trim() || market.toBase58();
  const memo = `PerpPulse via PREDICT pm-AMM | ${side} ${amountUsdc} USDC | ${question}`.slice(0, 200);

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), // SDK CU.HEAVY: the swap solves the pm-AMM invariant on-chain
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5_000 }),
    createAtaIdempotent(signer, signer, yesMint),
    createAtaIdempotent(signer, signer, noMint),
    ...(creatorAta && !creatorExists ? [createAtaIdempotent(signer, account.authority, usdcMint)] : []),
    swapIx,
    new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from(memo, "utf8") }),
  ];
  const message = new TransactionMessage({ payerKey: signer, recentBlockhash: bh.blockhash, instructions: ixs }).compileToV0Message();

  return {
    transaction: Buffer.from(new VersionedTransaction(message).serialize()).toString("base64"),
    blockhash: bh.blockhash,
    provider,
    market: market.toBase58(),
    question,
    side,
    amountUsdc,
    quote,
    minSharesOut,
    pool,
    usdcBalance: usdcBal,
    instructions: [
      "ComputeBudget: 1.4M CU limit (pm-AMM invariant solve), 5,000 µlamports/CU priority fee",
      `Associated Token: create your ${side === "YES" ? "YES" : "YES/NO"} outcome token accounts if missing (idempotent)`,
      ...(creatorAta && !creatorExists ? ["Associated Token: create the market creator's USDC account (fee recipient)"] : []),
      `PREDICT pm-AMM swap (${side === "YES" ? "usdcToYes" : "usdcToNo"}): ${amountUsdc} USDC in, ≥ ${minSharesOut.toFixed(4)} ${side} shares out (${(slippageBps / 100).toFixed(1)}% max slippage), 2% fee split DAO / creator`,
      `Memo: "${memo}"`,
    ],
    message:
      `Buy ≈${quote.sharesOut.toFixed(4)} ${side} shares for ${amountUsdc} USDC on PREDICT's pm-AMM ` +
      `(avg ${(quote.avgPrice * 100).toFixed(2)}¢, price ${(quote.startPrice * 100).toFixed(1)}% → ${(quote.endPrice * 100).toFixed(1)}%).`,
  };
}
