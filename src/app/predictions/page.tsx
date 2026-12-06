import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { PredictionsScanner } from "@/components/predictions-scanner";

export const metadata: Metadata = { title: "pm-AMM Hedge" };

export default function PredictionsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="pm-AMM Hedge"
        description="How PREDICT's pm-AMM prices a trade as liquidity decays toward expiry, then the live markets read from Solana: odds vs a model fair value, real slippage and fees, a one-signature PREDICT swap, and a hedge on the opposite perp."
        steps={[
          "Play with the sandbox: move the clock toward expiry and watch slippage and LP loss (LVR) rise.",
          "Open a live market for its quote, net edge after the 2% fee, and LVR at your size.",
          "Buy YES or NO on PREDICT (simulate first, then sign), or hedge it with the opposite perp.",
        ]}
      />
      <PredictionsScanner />
    </div>
  );
}
