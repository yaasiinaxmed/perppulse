import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { DeepLinkLoader } from "@/components/deep-link-loader";
import { FundingPanel } from "@/components/funding-panel";
import { MarketSelect } from "@/components/market-select";
import { MarketStrip } from "@/components/market-strip";
import { IconTile, PageHeader } from "@/components/page-header";
import { Simulator } from "@/components/simulator";
import { TradeBriefCard } from "@/components/TradeBriefCard";
import { DeRiskPlanCard } from "@/components/de-risk-plan-card";
import { WalletMarginCheck } from "@/components/WalletMarginCheck";

export const metadata: Metadata = { title: "Pre-Trade Calculator" };

export default function RiskPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Pre-Trade Calculator"
        description="Plan a leveraged trade before you open it. See the price where it gets liquidated, what holding it costs per hour, how likely a wick is to hit your liquidation, and the most leverage that stays safe."
        steps={[
          "Pick a market and a venue: Jupiter Perps (up to 250x) or Phoenix (order book).",
          "Set direction, collateral, leverage, entry, target and how long you'll hold.",
          "Read the verdict and AI brief, then lock a Risk Guard so you don't over-leverage later.",
        ]}
        actions={<MarketSelect />}
      />
      <Suspense fallback={null}>
        <DeepLinkLoader />
      </Suspense>
      <MarketStrip />
      <Simulator />
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <TradeBriefCard />
        </div>
        <div className="lg:col-span-5">
          <FundingPanel />
        </div>
      </div>
      <div className="grid gap-6 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <DeRiskPlanCard />
        </div>
        <div className="xl:col-span-4">
          <WalletMarginCheck />
        </div>
      </div>
      <Link
        href="/"
        className="card card-hover group flex items-center justify-between gap-4 p-5"
      >
        <div className="flex items-center gap-4">
          <IconTile>
            <ShieldCheck className="size-5" />
          </IconTile>
          <div>
            <p className="font-heading text-lg font-medium text-white">Already in a position that&apos;s too close to liquidation?</p>
            <p className="text-sm text-zinc-400">Open the Shield: top up collateral or auto-deleverage a live Jupiter Perps position in one signature.</p>
          </div>
        </div>
        <ArrowRight className="size-5 shrink-0 text-white transition-transform group-hover:translate-x-0.5" />
      </Link>
    </div>
  );
}
