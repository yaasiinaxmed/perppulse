import { ed25519 } from "@noble/curves/ed25519";
import { PublicKey } from "@solana/web3.js";
import { NextResponse, type NextRequest } from "next/server";
import { parseSiws } from "@/lib/siws";

export const dynamic = "force-dynamic";

/**
 * Verifies a Sign-In With Solana signature: ed25519 over the exact message bytes, signed by the
 * address in the message, for this host, issued within the last 10 minutes and not expired.
 */
export async function POST(req: NextRequest) {
  // signedMessage: base64 of the exact bytes the wallet signed (wallets build the text for solana:signIn).
  const b = (await req.json().catch(() => null)) as { signedMessage?: string; signature?: string } | null;
  const bytes = b?.signedMessage ? Buffer.from(b.signedMessage, "base64") : null;
  const message = bytes ? new TextDecoder().decode(bytes) : "";
  const f = message ? parseSiws(message) : null;
  if (!b?.signature || !bytes || !f) return NextResponse.json({ ok: false, error: "Malformed sign-in message" }, { status: 400 });
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
  const now = Date.now();
  const issued = Date.parse(f.issuedAt);
  const expires = f.expirationTime ? Date.parse(f.expirationTime) : now + 7 * 86_400_000;
  const problem =
    f.domain !== host
      ? "Sign-in message is for a different site"
      : !(issued <= now + 60_000 && now - issued < 10 * 60_000)
        ? "Sign-in message is too old, sign again"
        : !(expires > now)
          ? "Sign-in message has expired"
          : null;
  if (problem) return NextResponse.json({ ok: false, error: problem }, { status: 400 });
  try {
    const valid = ed25519.verify(Buffer.from(b.signature, "base64"), bytes, new PublicKey(f.address).toBytes());
    if (!valid) return NextResponse.json({ ok: false, error: "Signature does not match this wallet" }, { status: 401 });
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid signature or address" }, { status: 400 });
  }
  // Sessions are capped at 7 days whatever the message asks for.
  return NextResponse.json({ ok: true, address: f.address, expiresAt: Math.min(expires, now + 7 * 86_400_000) });
}
