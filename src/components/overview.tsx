"use client";

import { Activity, ArrowRight, Calculator, ShieldCheck, Target } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fmtNum, fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import type { FeedStatus, MarketSymbol } from "@/lib/types";
import { useNetworkStatus } from "./header";
import { IconTile, MetricCard, PageHeader, SectionHeader } from "./page-header";
import { useTerminal } from "./terminal-context";

const TOOLS = [
  {
    href: "/risk",
    icon: Calculator,
    title: "Pre-Trade Calculator",
    question: "Where does my trade get liquidated?",
    body: "Enter a trade and see its liquidation price, hourly cost, odds of a wick hitting liquidation, and the safest leverage.",
  },
  {
    href: "/",
    icon: ShieldCheck,
    title: "Liquidation Shield",
    question: "My position is in danger. How do I fix it?",
    body: "Find your Jupiter Perps position on-chain, then top up the exact USDC or auto-deleverage to a 15% buffer, in one signature or one Blink.",
  },
  {
    href: "/predictions",
    icon: Target,
    title: "pm-AMM Hedge",
    question: "Is this prediction market priced right?",
    body: "Live PREDICT pm-AMM odds against a model fair value, with real slippage, fees and net edge for your trade size.",
  },
] as const;

const PROVIDER_LABEL = { alchemy: "Alchemy", custom: "Custom RPC", public: "Public RPC" } as const;

function CoinTag({ symbol }: { symbol: string }) {
  return <span className="num text-[11px] font-semibold text-zinc-300">{symbol}</span>;
}

function FeedRow({ name, what, f }: { name: string; what: string; f: FeedStatus | null }) {
  const state = !f ? "connecting" : f.ok ? "live" : f.lastOk ? "stale" : "down";
  const color = state === "live" ? "bg-emerald-400" : state === "stale" ? "bg-amber-400" : state === "down" ? "bg-rose-400" : "bg-zinc-500";
  return (
    <li className="flex items-center justify-between gap-3 py-3" title={f?.error}>
      <div className="min-w-0">
        <p className="text-sm font-medium text-white">{name}</p>
        <p className="truncate text-xs text-zinc-500">{what}</p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.02] px-2.5 py-1 text-xs capitalize text-zinc-300">
        <span className={`size-1.5 rounded-full ${color}`} />
        {state === "stale" && f?.lastOk ? `stale ${new Date(f.lastOk).toLocaleTimeString()}` : state}
      </span>
    </li>
  );
}

export function Overview() {
  const { data, error, selectMarket } = useTerminal();
  const router = useRouter();
  const net = useNetworkStatus();
  const find = (s: MarketSymbol) => data?.markets.find((m) => m.symbol === s);

  const open = (s: MarketSymbol) => {
    selectMarket(s);
    router.push("/risk");
  };

  return (
    <div className="space-y-10">
      <PageHeader
        title="Live markets"
        description="Every feed PerpPulse uses, live: perp prices, funding, borrow fees and the Solana network via Alchemy. Click a market to plan a trade on it."
      />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Live market KPIs">
        {(["SOL", "BTC", "ETH"] as const).map((s) => {
          const m = find(s);
          const up = (m?.change24h ?? 0) >= 0;
          return (
            <MetricCard
              key={s}
              loading={!data}
              title={`${s}-PERP (USD)`}
              icon={<CoinTag symbol={s} />}
              value={m ? fmtPrice(m.markPrice) : "n/a"}
              sub={m ? `${fmtPct(m.change24h, 2, true)} 24h` : "No live price right now"}
              tone={m ? (up ? "pos" : "neg") : undefined}
            />
          );
        })}
        <MetricCard
          loading={net == null}
          title="Solana Network"
          icon={<Activity className="size-4" />}
          value={net?.ok ? fmtNum(net.slot) : "Offline"}
          sub={
            net?.ok
              ? `slot · ${net.tps != null ? `${fmtNum(net.tps)} TPS · ` : ""}${net.latencyMs}ms ${net.provider ? PROVIDER_LABEL[net.provider] : ""}`
              : "RPC not responding, retrying"
          }
          tone={net?.ok ? undefined : "neg"}
        />
      </section>

      <section>
        <SectionHeader title="What do you want to do?" description="Each page does one job. Pick the question you have." />
        <div className="grid gap-3 md:grid-cols-3">
          {TOOLS.map((t) => (
            <Link key={t.href} href={t.href} className="card card-hover group flex flex-col p-5">
              <IconTile>
                <t.icon className="size-5" />
              </IconTile>
              <p className="label mt-4">{t.title}</p>
              <p className="mt-1 font-heading text-lg font-medium text-white">{t.question}</p>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-zinc-400">{t.body}</p>
              <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-white">
                Open <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="grid gap-6 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <SectionHeader
            title="Live perp markets"
            description="Click a market to analyze a trade on it."
            right={
              data && (
                <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.02] px-3 py-1 text-xs text-zinc-300">
                  <span className="size-1.5 rounded-full bg-emerald-400 pulse-dot" />
                  Live · {new Date(data.updatedAt).toLocaleTimeString()}
                </span>
              )
            }
          />
          <div className="card overflow-hidden">
            {!data ? (
              <div className="space-y-3 p-5">
                {Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="skeleton h-9" />
                ))}
                {error && <p className="text-xs text-neg">Market feed unavailable, retrying…</p>}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table w-full min-w-[680px] text-sm">
                  <thead>
                    <tr className="text-left">
                      <th className="px-5 py-3.5">Market</th>
                      <th className="px-3 py-3.5 text-right">Price (USD)</th>
                      <th className="px-3 py-3.5 text-right">24h %</th>
                      <th className="px-3 py-3.5 text-right" title="Phoenix hourly funding: positive means longs pay shorts">
                        Funding / h
                      </th>
                      <th className="px-3 py-3.5 text-right" title="Jupiter Perps hourly borrow fee for longs">
                        Borrow / h
                      </th>
                      <th className="px-3 py-3.5 text-right">Max lev.</th>
                      <th className="px-5 py-3.5 text-right">Open interest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.markets.map((m) => {
                      const lev = (["jupiter", "phoenix"] as const)
                        .filter((v) => m.venues[v])
                        .map((v) => `${m.venues[v]!.maxLeverage}x ${v === "jupiter" ? "Jup" : "Phx"}`)
                        .join(" · ");
                      return (
                        <tr key={m.symbol} onClick={() => open(m.symbol)} className="cursor-pointer">
                          <td className="px-5 py-3.5">
                            <span className="font-medium text-white">{m.symbol}</span>
                            <span className="text-zinc-500"> / PERP</span>
                          </td>
                          <td className="num px-3 py-3.5 text-right text-white">{fmtPrice(m.markPrice)}</td>
                          <td className={`num px-3 py-3.5 text-right ${m.change24h >= 0 ? "text-pos" : "text-neg"}`}>
                            {fmtPct(m.change24h, 2, true)}
                          </td>
                          <td className="num px-3 py-3.5 text-right text-zinc-300">
                            {m.fundingHourly == null ? "n/a" : fmtPct(m.fundingHourly, 4, true)}
                          </td>
                          <td className="num px-3 py-3.5 text-right text-zinc-300">
                            {m.venues.jupiter ? fmtPct(m.venues.jupiter.carryHourlyLong, 4) : "n/a"}
                          </td>
                          <td className="num px-3 py-3.5 text-right text-zinc-300">{lev || "n/a"}</td>
                          <td className="num px-5 py-3.5 text-right text-zinc-300">{fmtUsd(m.openInterestUsd, { compact: true })}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {data.unavailable.length > 0 && (
                  <p className="border-t border-white/[0.08] px-5 py-3 text-xs text-warn">
                    Hidden (no live price): {data.unavailable.join(", ")}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="xl:col-span-4">
          <SectionHeader title="Data sources" description="Failed feeds show the last good value, marked stale." />
          <div className="card px-5 py-2">
            <ul className="divide-y divide-white/[0.08]">
              <FeedRow
                name="Solana RPC"
                what={net?.provider ? `${PROVIDER_LABEL[net.provider]} · wallets, positions, transactions` : "Wallets, positions, transactions"}
                f={net ? { ok: net.ok, lastOk: net.ok ? net.checkedAt : null } : null}
              />
              <FeedRow name="Jupiter Perps" what="SOL, ETH, BTC prices, borrow fees" f={data?.feeds.jupiterPerps ?? null} />
              <FeedRow name="Phoenix" what="Funding, open interest, leverage limits" f={data?.feeds.phoenix ?? null} />
              <FeedRow name="Jupiter Price" what="JUP and JTO spot price" f={data?.feeds.jupiterPrice ?? null} />
            </ul>
            <Link href="/how-it-works" className="my-3 inline-flex items-center gap-1.5 text-sm font-medium text-zinc-300 hover:text-white">
              How the numbers are calculated <ArrowRight className="size-4" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
