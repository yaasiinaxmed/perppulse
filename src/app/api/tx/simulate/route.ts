import { NextResponse, type NextRequest } from "next/server";
import { simulateTx } from "@/lib/shield-tx";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { transaction?: string } | null;
  if (!body?.transaction) return NextResponse.json({ error: "Missing transaction" }, { status: 400 });
  try {
    return NextResponse.json(await simulateTx(body.transaction));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Simulation failed" }, { status: 502 });
  }
}
