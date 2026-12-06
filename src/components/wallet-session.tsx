"use client";

import type { Adapter } from "@solana/wallet-adapter-base";
import { ConnectionProvider, useWallet, WalletProvider } from "@solana/wallet-adapter-react";
import { useWalletModal, WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocalStorage, writeLocal } from "@/lib/client-hooks";
import { siwsInput, siwsMessage } from "@/lib/siws";
import "@solana/wallet-adapter-react-ui/styles.css";

/**
 * One wallet connection for the whole app, with sign-in built into "Connect Wallet":
 *  - Picking a wallet runs the wallet's own Sign In With Solana (`solana:signIn`): ONE popup that
 *    connects and signs in together. The server verifies the ed25519 signature.
 *  - Wallets without `solana:signIn` connect, then sign the same message once.
 *  - The session lasts 7 days; reloads reconnect silently with no popup. Disconnect ends it.
 *  - Panels sign transactions through `signAndSend`; broadcasting goes through Alchemy (/api/tx/send).
 */

const SESSION_KEY = "perppulse.session.v1";
/** wallet-adapter's remembered wallet (useLocalStorage key "walletName"). */
const ADAPTER_WALLET_KEY = "walletName";

interface StoredSession {
  address: string;
  expiresAt: number;
}

export type WalletStatus = "disconnected" | "connecting" | "signing" | "verified";

interface WalletSessionValue {
  /** Connected wallet address. */
  address: string | null;
  /** Address that has signed in and been verified. */
  verifiedAddress: string | null;
  status: WalletStatus;
  walletName: string | null;
  error: string | null;
  connect: () => void;
  disconnect: () => Promise<void>;
  /** Signs a base64 v0 transaction with the connected wallet and sends it via Alchemy. Returns the signature. */
  signAndSend: (base64: string) => Promise<string>;
}

const Ctx = createContext<WalletSessionValue | null>(null);

/** A stored session is usable only if well-formed and unexpired (checked on every read). */
const parseSession = (raw: unknown): StoredSession | null => {
  const s = raw as StoredSession | null;
  return s && typeof s.address === "string" && typeof s.expiresAt === "number" && s.expiresAt > Date.now() ? s : null;
};
function readSession(): StoredSession | null {
  try {
    return parseSession(JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null"));
  } catch {
    return null;
  }
}
/** Persists (or clears) the session; every reader re-renders through useLocalStorage. */
const writeSession = (s: StoredSession | null) => writeLocal(SESSION_KEY, s);

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const friendly = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e ?? "Sign-in failed");
  return /reject|cancel|denied|declin|closed/i.test(msg) ? "Sign-in cancelled" : msg || "Sign-in failed";
};

async function verifySignIn(signedMessage: Uint8Array, signature: Uint8Array): Promise<StoredSession> {
  const res = await fetch("/api/auth/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ signedMessage: toBase64(signedMessage), signature: toBase64(signature) }),
  });
  const json = (await res.json()) as { ok: boolean; address?: string; expiresAt?: number; error?: string };
  if (!res.ok || !json.ok || !json.address || !json.expiresAt) throw new Error(json.error ?? "Sign-in failed");
  return { address: json.address, expiresAt: json.expiresAt };
}

/**
 * True while a connect + sign-in flow is running, so nothing else prompts the wallet.
 * Module-level because the autoConnect callback runs outside the wallet context; there is one provider per app.
 */
let flowBusy = false;

interface FlowState {
  signing: boolean;
  setSigning: (b: boolean) => void;
  error: string | null;
  setError: (e: string | null) => void;
}

function SessionProvider({ children, flow }: { children: ReactNode; flow: FlowState }) {
  const { publicKey, wallet, connected, connecting, signIn, signMessage, signTransaction, disconnect: adapterDisconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const [session] = useLocalStorage(SESSION_KEY, parseSession);
  const { signing, setSigning, error, setError } = flow;
  const attempted = useRef<string | null>(null);

  const address = connected && publicKey ? publicKey.toBase58() : null;
  const verifiedAddress = address && session?.address === address ? address : null;

  // Safety net: a connected wallet without a session for it (a wallet without solana:signIn, or a
  // switch to another account) signs in exactly once; if that is refused, it is disconnected.
  useEffect(() => {
    if (!address) {
      attempted.current = null;
      return;
    }
    if (verifiedAddress || flowBusy || attempted.current === address) return;
    attempted.current = address;
    flowBusy = true;
    (async () => {
      setSigning(true);
      setError(null);
      try {
        const input = siwsInput(window.location.host, window.location.origin, address);
        let signedMessage: Uint8Array;
        let signature: Uint8Array;
        if (signIn) {
          const out = await signIn(input);
          signedMessage = out.signedMessage;
          signature = out.signature;
        } else if (signMessage) {
          signedMessage = new TextEncoder().encode(siwsMessage({ ...input, address }));
          signature = await signMessage(signedMessage);
        } else throw new Error("This wallet cannot sign in");
        const s = await verifySignIn(signedMessage, signature);
        if (s.address !== address) throw new Error("The wallet signed in with a different account");
        writeSession(s);
      } catch (e) {
        setError(friendly(e));
        await adapterDisconnect().catch(() => undefined);
      } finally {
        flowBusy = false;
        setSigning(false);
      }
    })();
  }, [address, verifiedAddress, signIn, signMessage, adapterDisconnect, setSigning, setError]);

  // An explicit disconnect ends the session (a page reload does not).
  useEffect(() => {
    const adapter = wallet?.adapter;
    if (!adapter) return;
    const onDisconnect = () => {
      if (flowBusy) return;
      writeSession(null);
    };
    adapter.on("disconnect", onDisconnect);
    return () => {
      adapter.off("disconnect", onDisconnect);
    };
  }, [wallet]);

  const disconnect = useCallback(async () => {
    writeSession(null);
    setError(null);
    await adapterDisconnect().catch(() => undefined);
  }, [adapterDisconnect, setError]);

  const signAndSend = useCallback(
    async (base64: string) => {
      if (!publicKey || !signTransaction) {
        setVisible(true);
        throw new Error("Connect your wallet first");
      }
      const { VersionedTransaction } = await import("@solana/web3.js");
      const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
      const payer = tx.message.staticAccountKeys[0]?.toBase58();
      if (payer !== publicKey.toBase58()) throw new Error("This transaction was built for a different wallet than the one connected");
      // Phantom's guidance: simulate (sigVerify off) on our own RPC first, so the wallet is never asked
      // to sign something that would fail, which is what triggers its "could be malicious" warning.
      const pre = await fetch("/api/tx/simulate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transaction: base64 }),
      });
      const sim = (await pre.json().catch(() => ({}))) as { ok?: boolean; err?: string | null; error?: string };
      if (!pre.ok || !sim.ok) {
        throw new Error(`Not sent to your wallet: this transaction fails simulation on Alchemy (${sim.err ?? sim.error ?? "unknown error"}).`);
      }
      const signed = await signTransaction(tx);
      const res = await fetch("/api/tx/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transaction: toBase64(signed.serialize()) }),
      });
      const json = (await res.json()) as { signature?: string; error?: string };
      if (!res.ok || !json.signature) throw new Error(json.error ?? "Send failed");
      return json.signature;
    },
    [publicKey, signTransaction, setVisible],
  );

  const status: WalletStatus = signing ? "signing" : verifiedAddress ? "verified" : connecting ? "connecting" : "disconnected";

  const value = useMemo<WalletSessionValue>(
    () => ({
      address: verifiedAddress ?? (signing ? null : address),
      verifiedAddress,
      status,
      walletName: wallet?.adapter.name ?? null,
      error,
      connect: () => setVisible(true),
      disconnect,
      signAndSend,
    }),
    [address, verifiedAddress, signing, status, wallet, error, setVisible, disconnect, signAndSend],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function WalletSessionProvider({ children }: { children: ReactNode }) {
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flow = useMemo<FlowState>(() => ({ signing, setSigning, error, setError }), [signing, error]);

  // Without a valid session, forget the remembered wallet before the adapter mounts, so a reload
  // never connects without sign-in and the button reads "Connect Wallet".
  useState(() => {
    if (typeof window !== "undefined" && !readSession()) {
      try {
        localStorage.removeItem(ADAPTER_WALLET_KEY);
      } catch {
        /* ignore */
      }
    }
    return 0;
  });

  /**
   * Runs whenever a wallet is selected (or remembered on reload):
   *  - valid session → silent reconnect, no popup;
   *  - wallet supports solana:signIn → one popup that connects AND signs in;
   *  - otherwise → normal connect; the safety net above then signs the message once.
   */
  const autoConnect = useCallback(async (adapter: Adapter): Promise<boolean> => {
    if (readSession()) return true;
    if (!("signIn" in adapter) || typeof adapter.signIn !== "function") return true;
    flowBusy = true;
    setSigning(true);
    setError(null);
    try {
      const out = await adapter.signIn(siwsInput(window.location.host, window.location.origin));
      writeSession(await verifySignIn(out.signedMessage, out.signature));
      return false; // signIn already connected the wallet
    } catch (e) {
      setError(friendly(e));
      await adapter.disconnect().catch(() => undefined);
      throw e; // lets the provider reset the selected wallet, so the button returns to "Connect Wallet"
    } finally {
      flowBusy = false;
      setSigning(false);
    }
  }, []);

  // Wallet Standard wallets (Phantom, Solflare, Backpack…) are detected automatically.
  const wallets = useMemo(() => [], []);
  // The adapter needs an endpoint for context only: PerpPulse simulates and sends through its own Alchemy-backed API.
  const endpoint = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  return (
    <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect={autoConnect} onError={() => undefined}>
        <WalletModalProvider>
          <SessionProvider flow={flow}>{children}</SessionProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

export function useWalletSession(): WalletSessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWalletSession must be used inside WalletSessionProvider");
  return v;
}
