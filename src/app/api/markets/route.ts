import { NextResponse } from "next/server";
import { getMarkets } from "@/lib/perps-data";

export const dynamic = "force-dynamic";

export async function GET() {
  const data = await getMarkets();
  return NextResponse.json(data, { headers: { "cache-control": "public, s-maxage=15, stale-while-revalidate=30" } });
}
