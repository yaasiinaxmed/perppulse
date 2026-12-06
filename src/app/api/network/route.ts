import { NextResponse } from "next/server";
import { cached } from "@/lib/cache";
import { getNetworkStatus } from "@/lib/solana";

export const dynamic = "force-dynamic";

export async function GET() {
  const status = await cached("network", 8_000, getNetworkStatus);
  return NextResponse.json(status);
}
