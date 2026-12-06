"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useTerminal } from "./terminal-context";
import { useWalletSession } from "./wallet-session";

// The wallet button reads browser-only wallet state; render it client-side only (same as AlphaPulse).
const WalletMultiButton = dynamic(async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton, {
  ssr: false,
  loading: () => <div className="h-9 w-[150px] rounded-lg bg-white/90" aria-hidden />,
});

/** Keeps the app-wide wallet address (Shield, Predictions, Wallet check) on the connected wallet. */
export function WalletSync() {
  const { address } = useWalletSession();
  const { setWalletAddress } = useTerminal();
  useEffect(() => {
    if (address) setWalletAddress(address);
  }, [address, setWalletAddress]);
  return null;
}

/**
 * AlphaPulse-style wallet button. "Connect Wallet ⚡" connects AND signs in with one wallet popup
 * (Sign In With Solana); once connected it shows the address with Copy / Change wallet / Disconnect.
 */
export function WalletButton() {
  const { status, error } = useWalletSession();
  const [shownError, setShownError] = useState<string | null>(null);
  const [seenError, setSeenError] = useState(error);
  if (seenError !== error) {
    setSeenError(error);
    setShownError(!error || error === "Sign-in cancelled" ? null : error);
  }
  useEffect(() => {
    if (!shownError) return;
    const t = setTimeout(() => setShownError(null), 6000);
    return () => clearTimeout(t);
  }, [shownError]);

  return (
    <div className="relative">
      <WalletMultiButton>
        {status === "signing" ? "Signing in…" : status === "disconnected" || status === "connecting" ? "Connect Wallet ⚡" : undefined}
      </WalletMultiButton>
      {shownError && (
        <p className="absolute right-0 top-11 z-50 w-64 rounded-lg border border-rose-500/30 bg-[#11141b] px-3 py-2 text-xs text-rose-300 shadow-lg">
          {shownError}
        </p>
      )}
    </div>
  );
}
