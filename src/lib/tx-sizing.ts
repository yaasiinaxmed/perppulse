import "server-only";
import { ComputeBudgetProgram, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { withConnection } from "./solana";
import type { RpcProvider } from "./types";

/**
 * Compiles a single-signer v0 transaction whose compute budget is sized from its own simulation,
 * following Phantom's guidance for avoiding "This dApp could be malicious" simulation warnings:
 * one signer, explicit compute-unit AND loaded-account-data limits, and a sigVerify:false
 * simulation on our RPC (Alchemy) before the wallet is ever asked to sign.
 */

const MAX_UNITS = 1_400_000;
/** Solana's cap on loaded account data per transaction (64 MiB). */
const MAX_LOADED_BYTES = 64 * 1024 * 1024;

/** ComputeBudget instruction 4: SetLoadedAccountsDataSizeLimit(u32). */
function setLoadedAccountsDataSizeLimit(bytes: number): TransactionInstruction {
  const data = Buffer.alloc(5);
  data.writeUInt8(4, 0);
  data.writeUInt32LE(bytes, 1);
  return new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [], data });
}

export interface SizedTx {
  transaction: string;
  blockhash: string;
  lastValidBlockHeight: number;
  provider: RpcProvider;
  units: number;
  loadedBytes: number | null;
  /** True when the limits come from a successful simulation; false = fallback limits (the draft failed to simulate). */
  sized: boolean;
  /** Human-readable compute-budget line for instruction summaries. */
  budgetLine: string;
}

export async function compileSized(
  payer: PublicKey,
  body: TransactionInstruction[],
  opts: { microLamports: number; fallbackUnits: number },
): Promise<SizedTx> {
  const price = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: opts.microLamports });
  const compile = (blockhash: string, ixs: TransactionInstruction[]) =>
    new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());

  const { value, provider } = await withConnection(async (c) => {
    const bh = await c.getLatestBlockhash("confirmed");
    const draft = compile(bh.blockhash, [ComputeBudgetProgram.setComputeUnitLimit({ units: MAX_UNITS }), price, ...body]);
    const sim = await c
      .simulateTransaction(draft, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" })
      .catch(() => null);
    return { bh, sim: sim?.value ?? null };
  });

  const sim = value.sim as { err: unknown; unitsConsumed?: number; loadedAccountsDataSize?: number } | null;
  const ok = sim != null && sim.err == null && (sim.unitsConsumed ?? 0) > 0;
  const units = ok ? Math.min(MAX_UNITS, Math.ceil(sim!.unitsConsumed! * 1.15) + 5_000) : opts.fallbackUnits;
  const loaded =
    ok && sim!.loadedAccountsDataSize && sim!.loadedAccountsDataSize > 0
      ? Math.min(MAX_LOADED_BYTES, Math.ceil((sim!.loadedAccountsDataSize * 1.1) / 32_768) * 32_768)
      : null;

  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ...(loaded ? [setLoadedAccountsDataSizeLimit(loaded)] : []),
    price,
    ...body,
  ];
  const tx = compile(value.bh.blockhash, ixs);
  const mb = loaded ? `${(loaded / 1_048_576).toFixed(1)} MB` : null;
  return {
    transaction: Buffer.from(tx.serialize()).toString("base64"),
    blockhash: value.bh.blockhash,
    lastValidBlockHeight: value.bh.lastValidBlockHeight,
    provider,
    units,
    loadedBytes: loaded,
    sized: ok,
    budgetLine: ok
      ? `ComputeBudget: ${units.toLocaleString("en-US")} CU limit${mb ? ` · ${mb} loaded-data limit` : ""} (sized from an Alchemy simulation), ${opts.microLamports.toLocaleString("en-US")} µlamports/CU priority fee`
      : `ComputeBudget: ${units.toLocaleString("en-US")} CU limit, ${opts.microLamports.toLocaleString("en-US")} µlamports/CU priority fee`,
  };
}
