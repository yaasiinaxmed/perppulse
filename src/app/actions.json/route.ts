import { NextResponse } from "next/server";
import { ACTIONS_HEADERS } from "@/lib/actions-spec";

/** Solana Actions discovery: maps website paths to Action API paths for Blink clients. */
export function GET() {
  return NextResponse.json(
    { rules: [{ pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] },
    { headers: ACTIONS_HEADERS },
  );
}

export function OPTIONS() {
  return new NextResponse(null, { headers: ACTIONS_HEADERS });
}
