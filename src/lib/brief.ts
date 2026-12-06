import "server-only";
import OpenAI from "openai";
import { cached } from "./cache";
import { fmtHours, fmtPct, fmtPrice, fmtUsd } from "./format";
import { SAFE_BUFFER } from "./risk";
import type { Brief, Market, PositionInput, PredictionView, SimResult } from "./types";
import { VENUES } from "./venues";

export function perpBrief(m: Market, p: PositionInput, s: SimResult): Brief {
  const dir = p.direction;
  const funding = m.fundingHourly;
  const fundingApr = m.fundingAnnualized;
  const move = m.change24h;
  const crowded = fundingApr != null && Math.abs(fundingApr) > 0.25;
  const oiToVol = m.volume24hUsd && m.openInterestUsd != null ? m.openInterestUsd / m.volume24hUsd : null;
  const jup = m.jupiter;
  const venueName = VENUES[s.venue].name;
  const borrowing = s.carryKind === "borrow";
  const jupLine = jup
    ? ` On Jupiter Perps, ${dir.toLowerCase()}s pay ${fmtPct(dir === "LONG" ? jup.borrowHourlyLong : jup.borrowHourlyShort, 4)}/h borrow with ${dir === "LONG" ? "long" : "short"} utilization at ${fmtPct(dir === "LONG" ? jup.utilizationLong : jup.utilizationShort, 1)}.`
    : "";

  const fundingLine =
    funding != null
      ? `Phoenix funding at ${fmtPct(funding, 4)}/h (${fmtPct(fundingApr, 1)} APR), so ${funding >= 0 ? "longs pay shorts" : "shorts pay longs"}`
      : "the funding feed currently unavailable";
  const oiLine =
    oiToVol != null
      ? `Open interest is ${fmtUsd(m.openInterestUsd, { compact: true })}, ${oiToVol.toFixed(2)}x daily volume${oiToVol > 0.5 ? ": positioning is sticky and liquidation cascades can extend moves" : ": turnover is high relative to positioning"}.`
      : "Open interest data is unavailable right now.";
  const marketRead = `${m.perp} marks ${fmtPrice(m.markPrice)} (${fmtPct(move, 1, true)} 24h) with ${fundingLine}. ${oiLine}${jupLine}`;

  const sideAlignedWithFunding = !borrowing && funding != null && ((dir === "LONG" && funding < 0) || (dir === "SHORT" && funding > 0));
  const targetMove = p.exit / p.entry - 1;
  const edge =
    (sideAlignedWithFunding
      ? `You collect funding as a ${dir.toLowerCase()}, so carry works for you while the thesis plays out. `
      : `You pay ${borrowing ? `${venueName}'s hourly borrow fee` : `${venueName} funding`} as a ${dir.toLowerCase()}, so the thesis needs to play out fast. `) +
    (Math.abs(move) > 0.07 && Math.sign(move) !== (dir === "LONG" ? 1 : -1)
      ? `Fading a ${fmtPct(Math.abs(move), 1)} 24h move is a mean-reversion trade: size for a retest, not a V.`
      : `The ${fmtPct(Math.abs(targetMove), 1)} target is ${(Math.abs(Math.log(p.exit / p.entry)) / Math.max(s.holdSigmaPct, 1e-6)).toFixed(1)}σ over the hold, so it is ${Math.abs(Math.log(p.exit / p.entry)) / Math.max(s.holdSigmaPct, 1e-6) > 1.5 ? "a stretch target; scale out early" : "within one normal move"}.`);

  const trap =
    s.verdict === "TIGHT_MARGIN"
      ? `Liquidation at ${fmtPrice(s.liqPriceAfterHold)} is only ${fmtPct(s.distanceAfterHoldPct, 2)} away, and ${m.symbol}'s 1σ hold move is ${fmtPct(s.holdSigmaPct, 1)}: a ${fmtPct(s.liqTouchProb, 0)} chance of a wick through your stop-out before the target matters.`
      : s.verdict === "FUNDING_DRAG_TRAP"
        ? `${borrowing ? "Borrow fees take" : "Funding takes"} ${fmtUsd(s.fundingCost)} over ${fmtHours(p.holdHours)}${s.fundingShareOfProfit != null ? `, ${fmtPct(s.fundingShareOfProfit, 0)} of the target profit` : ""}. Holding a paying position through chop bleeds the edge even when direction is right.`
        : crowded
          ? `Funding is stretched at ${fmtPct(m.fundingAnnualized, 0)} APR, a crowding signal: a squeeze against the crowded side can hit your buffer quickly.`
          : `Main risk is a liquidation cascade through thin books: keep the ${fmtPct(s.distanceAfterHoldPct, 1)} buffer and do not add on adverse moves.`;

  const checklist = [
    { item: `Liquidation buffer ≥ ${fmtPct(SAFE_BUFFER, 0)} after funding`, pass: s.distanceAfterHoldPct >= SAFE_BUFFER },
    { item: `Leverage within ${venueName} cap (${s.maxLeverage}x)`, pass: !s.exceedsVenueMax },
    { item: "Liquidation touch odds under 25% over hold", pass: s.liqTouchProb < 0.25 },
    { item: `${borrowing ? "Borrow fees use" : "Funding uses"} under 35% of target profit`, pass: s.fundingShareOfProfit == null || s.fundingShareOfProfit < 0.35 },
    { item: "Target is reachable before liquidation", pass: !s.targetBeyondLiq },
    { item: "Net PnL at target is positive", pass: s.netPnl > 0 },
  ];

  return {
    subject: `${dir} ${m.perp} on ${venueName} · ${p.leverage}x · ${fmtUsd(p.collateral)} collateral`,
    verdict: s.verdictLabel,
    tone: s.verdict === "SAFE_BUFFER" ? "pos" : s.verdict === "TIGHT_MARGIN" ? "neg" : "warn",
    marketRead,
    edge,
    trap,
    checklist,
    sizing:
      s.verdict === "SAFE_BUFFER"
        ? `Size is acceptable. Max ${s.recommendedMaxLeverage}x keeps a ${fmtPct(SAFE_BUFFER, 0)} buffer; vol-adjusted max for this hold is ${s.volAdjustedMaxLeverage}x.`
        : `Reduce to ≤ ${Math.min(s.recommendedMaxLeverage, s.volAdjustedMaxLeverage)}x (same collateral = ${fmtUsd(p.collateral * Math.min(s.recommendedMaxLeverage, s.volAdjustedMaxLeverage), { compact: true })} notional)${s.verdict === "FUNDING_DRAG_TRAP" && s.fundingBreakevenHours != null ? ` and exit within ${fmtHours(s.fundingBreakevenHours / 2)}` : ""}.`,
    engine: "rules",
    generatedAt: Date.now(),
  };
}

export function predictionBrief(v: PredictionView): Brief {
  const venue = "PREDICT's pm-AMM";
  const delta = v.delta24h != null ? ` (${v.delta24h >= 0 ? "+" : ""}${(v.delta24h * 100).toFixed(0)}pt 24h)` : "";
  const depth =
    v.depthUsd != null
      ? `${fmtUsd(v.depthUsd, { compact: true })} pool value (L_eff ${fmtUsd(v.pool?.lEff ?? null, { compact: true })})`
      : "no pool liquidity yet";
  const timeLeft = v.daysLeft < 1 ? `${(v.daysLeft * 24).toFixed(1)} hours` : `${v.daysLeft.toFixed(0)} days`;
  const edgePts = v.edge != null ? (Math.abs(v.edge) * 100).toFixed(1) : null;
  const marketRead =
    `On ${venue}, YES trades at ${fmtPct(v.yesPrice, 0)}${delta} with ${depth} and ${timeLeft} to resolution. ` +
    (v.fairValue != null ? `PerpPulse fair value is ${fmtPct(v.fairValue, 0)}, a ${edgePts}pt edge on ${v.bestSide}.` : "There is no perp underlying to price it from, so odds stand as quoted.");
  const edge =
    v.signal === "YES UNDERPRICED"
      ? `YES pays ${v.payoffMultiple!.toFixed(1)}x for an outcome the model rates at ${fmtPct(v.fairValue, 0)}. ${v.modelNote}`
      : v.signal === "YES OVERPRICED"
        ? `NO pays ${v.payoffMultiple!.toFixed(2)}x while the market overrates YES by ${edgePts}pt. ${v.modelNote}`
        : v.fairValue != null
          ? `No clear mispricing; the edge is under 4pt. ${v.modelNote}`
          : `No quant edge available. Any position here is a discretionary view on the event.`;
  const crowdJump = v.delta24h != null && Math.abs(v.delta24h) >= 0.08;
  const thin = v.depthUsd == null || v.depthUsd < 50_000;
  const trap = crowdJump
    ? `The ${(Math.abs(v.delta24h!) * 100).toFixed(0)}pt 24h repricing suggests momentum chasing; odds can snap back before resolution, so leg in.`
    : thin
      ? `Depth is thin (${depth}): slippage on size eats most of a small edge.`
      : v.yesPrice >= 0.85 || v.yesPrice <= 0.15
        ? `Consensus is crowded at ${fmtPct(v.yesPrice, 0)}: the cheap side pays well but loses most of the time; size it as a lottery ticket.`
        : v.fairValue != null
          ? `Model risk: realized vol can understate event risk near expiry.`
          : `Without a model, the main risk is overpaying for a narrative.`;
  return {
    subject: v.question,
    verdict: v.signal,
    tone: v.signal === "YES UNDERPRICED" ? "pos" : v.signal === "YES OVERPRICED" ? "neg" : "warn",
    marketRead,
    edge,
    trap,
    checklist: [
      { item: "Edge ≥ 4pt versus model", pass: v.edge != null && Math.abs(v.edge) >= 0.04 },
      { item: "Depth ≥ $50K for clean fills", pass: v.depthUsd != null && v.depthUsd >= 50_000 },
      { item: "No 24h momentum spike (|Δ| < 8pt)", pass: !crowdJump },
      { item: "Resolution within 120 days", pass: v.daysLeft <= 120 },
    ],
    sizing:
      v.kellyQuarter != null && v.kellyQuarter > 0.005
        ? `Quarter-Kelly suggests ${fmtPct(v.kellyQuarter, 1)} of bankroll on ${v.bestSide}.`
        : "Edge too small or unmodelled; no Kelly-sized position. Pass or paper-trade.",
    engine: "rules",
    generatedAt: Date.now(),
  };
}

const BRIEF_SCHEMA = {
  type: "object",
  properties: {
    marketRead: { type: "string" },
    edge: { type: "string" },
    trap: { type: "string" },
  },
  required: ["marketRead", "edge", "trap"],
  additionalProperties: false,
};

const SYSTEM_PROMPT =
  "You are a risk desk analyst writing a pre-trade brief for Solana perps and prediction markets. " +
  "Use only the numbers in the facts JSON; never invent prices or rates. marketRead: exactly two crisp sentences. " +
  "edge: one or two sentences on the asymmetric edge or catalyst. trap: one or two sentences on the main liquidation or crowding trap. " +
  "Plain text, no markdown, no advice disclaimers.";

type Narrative = { marketRead: string; edge: string; trap: string };

function parseNarrative(text: string): Narrative | null {
  try {
    const p = JSON.parse(text) as Partial<Narrative>;
    return p.marketRead && p.edge && p.trap ? { marketRead: p.marketRead, edge: p.edge, trap: p.trap } : null;
  } catch {
    return null;
  }
}

async function narrateWithOpenAI(brief: Brief, facts: unknown): Promise<Narrative | null> {
  const client = new OpenAI({ timeout: 25_000, maxRetries: 1 });
  const res = await client.responses.create({
    model: process.env.OPENAI_MODEL?.trim() || "gpt-6.2-sol",
    instructions: SYSTEM_PROMPT,
    input: JSON.stringify({ draft: brief, facts }),
    text: { format: { type: "json_schema", name: "risk_brief", schema: BRIEF_SCHEMA, strict: true } },
  });
  return parseNarrative(res.output_text);
}

/**
 * OpenAI writes the three narrative sections from the rules-engine facts.
 * Numbers, verdict, checklist and sizing stay rule-based. Identical drafts are
 * served from a 2-minute cache so auto-generation never repeats a paid call.
 * Without OPENAI_API_KEY, or if the call fails, the rules-engine text is returned.
 */
export async function upgradeBrief(brief: Brief, facts: unknown): Promise<Brief> {
  if (!process.env.OPENAI_API_KEY) return brief;
  const { generatedAt: _t, ...draft } = brief;
  void _t;
  try {
    const n = await cached(`brief:${JSON.stringify(draft)}`, 120_000, () => narrateWithOpenAI(brief, facts));
    if (n) return { ...brief, ...n, engine: "openai" };
  } catch (err) {
    console.warn("[brief] OpenAI narration failed, using rules engine:", err instanceof Error ? err.message : err);
  }
  return brief;
}
