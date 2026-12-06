import { NextResponse, type NextRequest } from "next/server";
import { getWalletBalances, isSolanaAddress } from "@/lib/solana";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim() ?? "";
  if (!isSolanaAddress(address)) {
    return NextResponse.json({ error: "Enter a valid Solana address (base58, 32–44 chars)." }, { status: 400 });
  }
  try {
    return NextResponse.json(await getWalletBalances(address));
  } catch {
    return NextResponse.json({ error: "Solana RPC unavailable. Try again shortly." }, { status: 502 });
  }
}
