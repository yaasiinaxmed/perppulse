"use client";

import { BookOpen, Calculator, Flame, ShieldCheck, Target } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { fmtNum } from "@/lib/format";
import type { NetworkStatus } from "@/lib/types";
import { Logo } from "./logo";
import { WalletButton } from "./wallet-button";
import { useTerminal } from "./terminal-context";

const PROVIDER_LABEL = { alchemy: "Alchemy RPC", custom: "Custom RPC", public: "Public RPC" } as const;

export const NAV = [
  { href: "/", label: "Shield", short: "Shield", icon: ShieldCheck },
  { href: "/risk", label: "Pre-Trade Calculator", short: "Pre-Trade", icon: Calculator },
  { href: "/predictions", label: "pm-AMM Hedge", short: "pm-AMM", icon: Target },
  { href: "/how-it-works", label: "How It Works", short: "Guide", icon: BookOpen },
] as const;

export function useNetworkStatus(): NetworkStatus | null {
  const [status, setStatus] = useState<NetworkStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/network")
        .then((r) => r.json() as Promise<NetworkStatus>)
        .then((s) => alive && setStatus(s))
        .catch(() => undefined);
    load();
    const id = setInterval(load, 12_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return status;
}

function NetworkPill() {
  const status = useNetworkStatus();
  const ok = status?.ok;
  const color = status == null ? "bg-zinc-500" : ok ? "bg-emerald-400" : "bg-rose-400";
  return (
    <span
      className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 text-sm font-medium text-zinc-300"
      title={ok ? `${status.provider ? PROVIDER_LABEL[status.provider] : ""} · slot ${fmtNum(status.slot)} · ${status.latencyMs}ms` : undefined}
    >
      <span className={`size-2 rounded-full ${color} ${ok ? "pulse-dot" : ""}`} />
      <span className="hidden sm:inline">{status == null ? "Connecting" : ok ? "Mainnet" : "RPC offline"}</span>
    </span>
  );
}

const isActive = (pathname: string | null, href: string) =>
  !!pathname && (href === "/" ? pathname === "/" : pathname.startsWith(href));

export function Header() {
  const pathname = usePathname();
  const { loadHighRiskTrade, data } = useTerminal();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`sticky top-0 z-40 w-full border-b transition-colors duration-200 ${
        scrolled ? "border-white/[0.06] bg-[#0b0d12]/70 backdrop-blur-md" : "border-transparent"
      }`}
    >
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="shrink-0" aria-label="PerpPulse home">
          <Logo size={30} />
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                isActive(pathname, n.href) ? "bg-white/[0.06] text-white" : "text-zinc-400 hover:text-white"
              }`}
            >
              {n.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <NetworkPill />
          <button
            onClick={loadHighRiskTrade}
            disabled={!data}
            title="Loads a 35x SOL long held for 5 days into the Pre-Trade Calculator"
            className="btn-ghost h-9 px-3"
          >
            <Flame className="size-4 text-rose-500" />
            <span className="hidden xl:inline">Try a risky trade</span>
          </button>
          <WalletButton />
        </div>
      </div>

      <nav className="border-t border-white/[0.06] bg-[#0b0d12]/80 backdrop-blur-md lg:hidden" aria-label="Primary mobile">
        <div className="mx-auto grid max-w-7xl grid-cols-4 px-2">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`flex flex-col items-center gap-1 py-2 text-[11px] font-medium ${
                isActive(pathname, n.href) ? "text-white" : "text-zinc-500"
              }`}
            >
              <n.icon className="size-4" />
              {n.short}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  );
}
