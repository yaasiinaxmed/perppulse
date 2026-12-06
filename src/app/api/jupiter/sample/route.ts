import { NextResponse, type NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { cached } from "@/lib/cache";
import { SAMPLE_OWNERS } from "@/lib/jupiter-sample";
import { walletPositions } from "@/lib/shield-exec";
import { USDC_MINT, withConnection } from "@/lib/solana";

export const dynamic = "force-dynamic";


async function usdcBalance(owner: string): Promise<number | null> {
  const ata = PublicKey.findProgramAddressSync(
    [new PublicKey(owner).toBuffer(), new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA").toBuffer(), new PublicKey(USDC_MINT).toBuffer()],
    new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
  )[0];
  try {
    return (await withConnection((c) => c.getTokenAccountBalance(ata))).value.value.uiAmount;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const buffer = Math.min(0.9, Math.max(0.01, Number(req.nextUrl.searchParams.get("buffer") ?? 0.15) || 0.15));
  try {
    const owner = await cached("jup-sample-owner", 5 * 60_000, async () => {
      for (const o of SAMPLE_OWNERS) {
        const { positions } = await walletPositions(o, buffer).catch(() => ({ positions: [] }));
        if (positions.length > 0) return o;
      }
      throw new Error("None of the sample wallets has an open Jupiter Perps position right now");
    });
    const [{ positions, provider }, usdc] = await Promise.all([walletPositions(owner, buffer), usdcBalance(owner)]);
    return NextResponse.json({ owner, positions, provider, usdcBalance: usdc, sample: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No sample position available" }, { status: 404 });
  }
}
