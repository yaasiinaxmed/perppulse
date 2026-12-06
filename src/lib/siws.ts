/**
 * Sign-In With Solana (SIWS), in the exact text format wallets validate
 * (same layout as @solana/wallet-standard-util createSignInMessageText).
 * The client asks the wallet to sign it; the server verifies it.
 */
export const SESSION_DAYS = 7;
export const SIWS_STATEMENT = "Sign in to PerpPulse. This proves you own this wallet. It is free, sends no transaction and moves no funds.";

export interface SiwsInput {
  domain: string;
  address?: string;
  statement: string;
  uri: string;
  version: "1";
  chainId: "mainnet";
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

export function siwsInput(domain: string, uri: string, address?: string): SiwsInput {
  const now = new Date();
  return {
    domain,
    ...(address ? { address } : {}),
    statement: SIWS_STATEMENT,
    uri,
    version: "1",
    chainId: "mainnet",
    // Alphanumeric, ≥ 8 chars, per the SIWS spec.
    nonce: Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join(""),
    issuedAt: now.toISOString(),
    expirationTime: new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString(),
  };
}

/** Message text for wallets without `solana:signIn` (signed with signMessage instead). */
export function siwsMessage(f: SiwsInput & { address: string }): string {
  return (
    `${f.domain} wants you to sign in with your Solana account:\n${f.address}\n\n${f.statement}\n\n` +
    [`URI: ${f.uri}`, `Version: ${f.version}`, `Chain ID: ${f.chainId}`, `Nonce: ${f.nonce}`, `Issued At: ${f.issuedAt}`, `Expiration Time: ${f.expirationTime}`].join("\n")
  );
}

export interface ParsedSiws {
  domain: string;
  address: string;
  nonce: string;
  issuedAt: string;
  expirationTime: string | null;
}

export function parseSiws(message: string): ParsedSiws | null {
  const lines = message.split("\n");
  const head = lines[0]?.match(/^(.+) wants you to sign in with your Solana account:$/);
  const field = (k: string) => lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2) ?? null;
  const address = lines[1]?.trim() ?? "";
  const nonce = field("Nonce");
  const issuedAt = field("Issued At");
  if (!head || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) || !nonce || !issuedAt) return null;
  return { domain: head[1], address, nonce, issuedAt, expirationTime: field("Expiration Time") };
}
