"use client";

import { fmtUsd } from "@/lib/format";
import { VENUE_IDS, VENUES } from "@/lib/venues";
import { FundingChart } from "./charts";
import { useTerminal } from "./terminal-context";

export function FundingPanel() {
  const { market } = useTerminal();
  if (!market) return <div className="card h-[220px] animate-pulse" />;
  return (
    <div className="card p-5">
      <div className="flex items-baseline justify-between">
        <h3 className="text-[15px] font-semibold">Phoenix funding · {market.perp}</h3>
        <span className="text-[11px] text-faint">hourly, 72h</span>
      </div>
      <div className="mt-4">
        {market.fundingHistory.length > 0 ? (
          <FundingChart history={market.fundingHistory} />
        ) : (
          <p className="py-8 text-center text-xs text-muted">Funding history unavailable from Phoenix right now.</p>
        )}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-edge pt-3 text-xs">
        <div>
          <div className="label">24h volume</div>
          <div className="num mt-0.5" title="Jupiter Perps + Phoenix">{fmtUsd(market.volume24hUsd, { compact: true })}</div>
        </div>
        <div>
          <div className="label">OI / volume</div>
          <div className="num mt-0.5">
            {market.openInterestUsd != null && market.venues.phoenix?.volume24hUsd
              ? `${(market.openInterestUsd / market.venues.phoenix.volume24hUsd).toFixed(2)}x`
              : "n/a"}
          </div>
        </div>
        <div>
          <div className="label">Max leverage</div>
          <div className="num mt-0.5 text-[11px]">
            {VENUE_IDS.filter((v) => market.venues[v])
              .map((v) => `${VENUES[v].name.split(" ")[0]} ${market.venues[v]!.maxLeverage}x`)
              .join(" · ")}
          </div>
        </div>
      </div>
    </div>
  );
}
