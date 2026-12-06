import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, Calculator, Database, Hammer, Lock, ShieldCheck, Sigma, Target } from "lucide-react";
import { IconTile, PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "How it works" };

const PAGES = [
  {
    href: "/risk",
    icon: Calculator,
    title: "Pre-Trade Calculator",
    text: "For planning a trade. You enter market, venue, size, leverage and hold time. You get the liquidation price, the cost of holding, the odds of being liquidated by a normal price swing, a SAFE / TIGHT / FUNDING DRAG verdict and an AI-written brief.",
  },
  {
    href: "/",
    icon: ShieldCheck,
    title: "Liquidation Shield (home)",
    text: "For a position you already have on Jupiter Perps. It reads your position from the blockchain and offers two rescues to a 15% buffer: top up the exact USDC (size unchanged) or auto-deleverage (cut size, keep collateral, no USDC needed). You see liquidation before → after, simulate on Alchemy, then sign, or share it as a Blink. A watchdog builds an Emergency Rescue Blink when the distance to liquidation drops under your threshold.",
  },
  {
    href: "/predictions",
    icon: Target,
    title: "pm-AMM Hedge",
    text: "For PREDICT's on-chain markets. It shows the market's odds next to a model fair value and, for your trade size, the real cost after slippage and the 2% fee. You can then buy YES or NO on PREDICT's pm-AMM with one signature.",
  },
] as const;

const TERMS: [string, string][] = [
  ["Liquidation price", "The price where the venue closes your position because your collateral no longer covers the loss. Further away is safer."],
  ["Maintenance margin", "The minimum collateral a venue requires you to keep. Jupiter Perps uses 0.2% (read on-chain). Phoenix sets it per market."],
  ["Funding / borrow", "What it costs to hold a position. Phoenix charges funding between longs and shorts every hour. Jupiter charges an hourly borrow fee. Both slowly eat your collateral, which moves liquidation closer."],
  ["Buffer", "How far the liquidation price is from the current price, in %. The Shield rescues to 15% (or a volatility-adjusted level: 2.5σ of a 3-day move)."],
  ["Auto-deleverage", "A partial close that keeps your collateral in the position. Size falls, so leverage falls and liquidation moves away, with no new USDC. The closed slice realises its share of PnL."],
  ["Watchdog", "An alert rule on the distance to liquidation (8%, 10% or 12%). When it trips, PerpPulse builds an Emergency Rescue Blink you can open from your phone."],
  ["Liquidation odds", "The chance that price touches your liquidation level at some point during your hold, based on 30-day realized volatility."],
  ["Risk Guard", "A personal limit on leverage and collateral that you lock in. The calculator warns you when a trade breaks it."],
  ["pm-AMM", "The pricing curve PREDICT uses. Liquidity shrinks as the market nears its end date, so prices stay fair and LPs aren't hurt by late, informed trades."],
  ["Implied probability", "The market's current price for YES, read as a chance between 0% and 100%."],
  ["Slippage and net edge", "Bigger trades move the price. Net edge is your expected advantage after slippage and fees. If it's below zero, the trade isn't worth it."],
  ["LVR", "Loss-versus-rebalancing: what liquidity providers expect to lose each day to better-informed traders."],
  ["Blink", "A shareable Solana link that any Blink-aware wallet or site can open to sign the same Shield transaction."],
];

const MATH: [string, string][] = [
  ["Liquidation (long)", "(entry − collateral / size) ÷ (1 − maintenance)"],
  ["Liquidation (short)", "(entry + collateral / size) ÷ (1 + maintenance)"],
  ["Liquidation odds", "2 · N(−|ln(liq / entry)| ÷ σ√T)"],
  ["Shield top-up", "(liquidation − target) × position size in tokens"],
  ["Deleverage liq.", "entry × (1 ∓ (C₁ − r·S₁) ÷ S₁), C₁ = C + min(0, realised PnL − fees), r calibrated from Jupiter's liq."],
  ["pm-AMM price", "P = Φ((y − x) / L_eff),  L_eff = L · √(T − t)"],
  ["Expected LVR", "pool value ÷ (2 · time left)"],
];

const SOURCES: [string, string][] = [
  ["Solana RPC (Alchemy)", "Network status, wallet balances, your Jupiter Perps positions, PREDICT pools, transaction simulation and sending."],
  ["Jupiter Perps", "SOL, ETH and BTC prices, borrow fees, pool liquidity, the quote for your new liquidation price after a top-up, and the exact fees of a size cut."],
  ["Phoenix", "Hourly funding, open interest, leverage limits and fees, plus candles for 30-day volatility."],
  ["PREDICT pm-AMM", "Every market account, read straight from the program on Solana mainnet."],
];

const BUILD_LOG: { title: string; detail: string; where: string }[] = [
  {
    title: "Auto-Deleverage rescue mode",
    detail:
      "Real createDecreasePositionMarketRequest (collateralUsdDelta = 0, sizeUsdDelta = cut) encoded from the on-chain IDL, with the decrease request PDA, an idempotent receiving account and a ±5% fill guard. The cut is solved by bisection for the 15% buffer; liquidation after is calibrated from Jupiter's own liquidation price and priced with Jupiter's quoted fees.",
    where: "/ · /api/actions/hedge?mode=deleverage",
  },
  {
    title: "Liquidation Watchdog + Emergency Rescue Blink",
    detail: "Alert rule (distance < 8 / 10 / 12%) with optional Telegram handle and webhook, an Emergency Rescue Blink whose card carries live rescue math, and a mobile message preview.",
    where: "/ · /api/actions/hedge?owner=…",
  },
  {
    title: "PREDICT pm-AMM execution",
    detail:
      "Real `swap` (USDC → YES/NO) built against PREDICT's program, with idempotent outcome-token accounts, a min-output guard priced off the live pool, and a memo tagging PerpPulse-routed trades. Also served as a Blink.",
    where: "/predictions drawer · /api/predict/swap · /api/actions/predict",
  },
  {
    title: "On-chain PREDICT market reader + pm-AMM analytics",
    detail: "Every Market account read from mainnet, reserves rescaled with L_eff = L·√(T − t), fee-aware slippage, net edge, break-even size and LVR.",
    where: "/predictions",
  },
  {
    title: "Jupiter Perps position scanner + collateral top-up",
    detail:
      "Position PDAs derived and read in one getMultipleAccounts call; createIncreasePositionMarketRequest with sizeUsdDelta = 0 encoded from the on-chain IDL; liquidation price before → after from Jupiter's quote.",
    where: "/",
  },
  {
    title: "Solana Actions / Blinks",
    detail: "Liquidation Shield and PREDICT trade Actions (spec v2.4, actions.json), with Alchemy simulateTransaction and send.",
    where: "/api/actions/hedge · /api/actions/predict · /actions.json",
  },
  {
    title: "Venue abstraction",
    detail: "One risk engine over Jupiter Perps (pool, borrow fee, 0.2% maintenance read from custody accounts) and Phoenix (order book, funding, live risk factors).",
    where: "src/lib/venues.ts",
  },
  {
    title: "Cross-market delta hedge",
    detail: "Hedges a prediction position with the opposite perp (shares × dP/d ln S) and opens the Pre-Trade Calculator pre-filled.",
    where: "/predictions drawer → /risk",
  },
  {
    title: "Pre-Trade Risk Guard + liquidation odds",
    detail: "Locked leverage and collateral limits with breach alerts; liquidation-touch probability from 30-day realized volatility.",
    where: "/risk",
  },
  {
    title: "Multi-page UI",
    detail: "Shield landing with a live status bar, Pre-Trade Calculator, pm-AMM Hedge, Live markets and this guide, each with plain-language steps and Live / Stale / Simulation Preview badges.",
    where: "all pages",
  },
];

const VERIFIED = [
  "PREDICT swap (YES and NO, $1–2) simulated OK on Alchemy against the live mainnet pool: ~680k CU in the pm-AMM program; the off-chain quote matched the program within 0.1%.",
  "Jupiter add-collateral request for a live SOL short simulated OK on Alchemy (~137k CU); Jupiter's quote confirmed the 15% buffer target.",
  "Jupiter auto-deleverage (createDecreasePositionMarketRequest) simulated OK on Alchemy for a live SOL short (~153k CU, USDC receiving account) and a live SOL long (~166k CU, wSOL receiving account).",
  "No-position preview transaction simulated OK (~51k CU); invalid accounts are rejected.",
];

function Section({ icon: Icon, title, children }: { icon: typeof BookOpen; title: string; children: React.ReactNode }) {
  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex items-center gap-3">
        <IconTile>
          <Icon className="size-5" />
        </IconTile>
        <h2 className="font-heading text-xl font-medium text-white">{title}</h2>
      </div>
      {children}
    </section>
  );
}

export default function HowItWorksPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="How it works"
        description="What each page is for, what the terms mean, where the data comes from and how the numbers are calculated. Plain language first, formulas at the end."
      />

      <Section icon={BookOpen} title="The three tools">
        <div className="grid gap-4 md:grid-cols-3">
          {PAGES.map((p) => (
            <Link key={p.href} href={p.href} className="group rounded-lg border border-white/[0.08] bg-white/[0.02] p-5 transition-colors card-hover">
              <p className="flex items-center gap-2 font-semibold text-white">
                <p.icon className="size-4 text-violet-300" />
                {p.title}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">{p.text}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-white">
                Open <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </Section>

      <Section icon={BookOpen} title="Key terms">
        <dl className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          {TERMS.map(([t, d]) => (
            <div key={t} className="border-l-2 border-violet-500/40 pl-4">
              <dt className="font-semibold text-white">{t}</dt>
              <dd className="mt-1 text-sm leading-relaxed text-zinc-400">{d}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section icon={Database} title="Where the data comes from">
          <ul className="space-y-3">
            {SOURCES.map(([s, d]) => (
              <li key={s}>
                <p className="font-semibold text-white">{s}</p>
                <p className="text-sm text-zinc-400">{d}</p>
              </li>
            ))}
          </ul>
          <p className="mt-4 rounded-md border border-white/[0.08] bg-white/[0.02] p-3 text-xs text-muted">
            No mock data. When a source fails, the last good value is shown and labelled <span className="text-warn">stale</span>, or the
            market is hidden. Fallback settings are marked as config.
          </p>
        </Section>

        <Section icon={Sigma} title="The math">
          <dl className="divide-y divide-white/[0.08]">
            {MATH.map(([k, v]) => (
              <div key={k} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <dt className="text-sm text-zinc-400">{k}</dt>
                <dd className="num text-[13px] text-white">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted">N = normal CDF, σ = annualized volatility, T = hold time in years, Φ = normal CDF on the pm-AMM curve.</p>
        </Section>
      </div>

      <Section icon={Hammer} title="Hackathon build log">
        <p className="mb-4 text-sm text-zinc-400">
          Built during the Solana Perps &amp; Prediction Markets Hackathon (submission deadline December 8, 2026). Everything below is new in
          this build.
        </p>
        <ol className="divide-y divide-white/[0.08]">
          {BUILD_LOG.map((b, i) => (
            <li key={b.title} className="grid gap-1 py-3 sm:grid-cols-[2rem_1fr_auto] sm:gap-4">
              <span className="num text-xs text-zinc-500">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <p className="font-medium text-white">{b.title}</p>
                <p className="mt-0.5 text-sm leading-relaxed text-zinc-400">{b.detail}</p>
              </div>
              <span className="num text-[11px] text-zinc-500 sm:text-right">{b.where}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 rounded-md border border-white/[0.08] bg-white/[0.02] p-4">
          <p className="label mb-2">Verified against mainnet (Alchemy simulateTransaction)</p>
          <ul className="space-y-1.5 text-sm text-zinc-400">
            {VERIFIED.map((v) => (
              <li key={v} className="flex gap-2">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-emerald-400" />
                {v}
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <Section icon={Lock} title="Your safety">
        <ul className="grid gap-3 text-sm text-zinc-400 md:grid-cols-3">
          <li className="rounded-md border border-white/[0.08] bg-white/[0.02] p-4">
            <p className="font-semibold text-white">You always sign</p>
            PerpPulse never holds keys or funds. Every transaction is built for your wallet to review and sign.
          </li>
          <li className="rounded-md border border-white/[0.08] bg-white/[0.02] p-4">
            <p className="font-semibold text-white">Simulate first</p>
            Every Shield transaction can be simulated on Alchemy before you sign, so you see whether it would succeed.
          </li>
          <li className="rounded-md border border-white/[0.08] bg-white/[0.02] p-4">
            <p className="font-semibold text-white">Not financial advice</p>
            These are analytics. Models use past volatility and can&apos;t predict sudden moves.
          </li>
        </ul>
      </Section>
    </div>
  );
}
