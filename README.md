# PerpPulse

**Autonomous Liquidation Shield & Solana Execution Blink for Jupiter Perps** (wedge: Trading: Bots, Agents & Execution Blinks), with a pre-trade risk calculator and a PREDICT pm-AMM hedge scanner. Built for the Solana Perps & Prediction Markets Hackathon.

**Live demo:** https://perppulse.yasinahmed.xyz (mirror: [perppulse.vercel.app](https://perppulse.vercel.app)) · **Blink:** [dial.to](https://dial.to/?action=solana-action%3Ahttps%3A%2F%2Fperppulse.yasinahmed.xyz%2Fapi%2Factions%2Fhedge%3Fowner%3DAhHdYm4exzexzUdndkUoj9SQUGq3PA1ruFhTQD5LEKQ7%26buffer%3D0.15) · **Video:** [youtu.be/8HxNu_ElWpA](https://youtu.be/8HxNu_ElWpA) · Submission text and demo script: [SUBMISSION.md](SUBMISSION.md)

Open the site and a live sample Jupiter Perps position loads automatically. Press **Build & simulate** to run the real rescue transaction through Alchemy `simulateTransaction`.

PerpPulse answers the questions a leveraged trader should ask before and after clicking *Long*, then fixes the problem on-chain:

1. **Where do I get liquidated, and how likely is it?** Liquidation price per venue, distance to liquidation, margin health, and the probability of a wick through liquidation over the hold.
2. **What does holding cost me?** Borrow fees (pool venues) or funding (orderbook venues) over the hold, fees, net PnL at target, and the hour carry eats the trade.
3. **How do I de-risk right now?** Two one-signature rescues for a live **Jupiter Perps** position, both sized to a 15% (or vol-adjusted) buffer: **Add Collateral** (`createIncreasePositionMarketRequest`, size unchanged) or **Auto-Deleverage** (`createDecreasePositionMarketRequest`, collateral kept, no new USDC). Both are a **Solana Blink**, and a **Liquidation Watchdog** builds an Emergency Rescue Blink when the distance to liquidation drops under your threshold.
4. **Is a prediction market mispriced, and can I trade it?** Live **PREDICT pm-AMM** pools read on-chain, priced with the pm-AMM invariant, slippage, net edge and LVR, then **traded on PREDICT's pm-AMM with one signature** (or a Blink).

## Why Solana

Perp risk is a real-time problem: liquidation distance shrinks with every tick and every funding or borrow interval.

- **~400ms slots and fast finality:** a collateral top-up triggered by a risk verdict lands before the next leg of a cascade.
- **Sub-cent fees:** acting on "add $X collateral" or "cut to 6x" costs almost nothing, so risk management isn't taxed.
- **One shared state:** wallet balances, Jupiter Perps positions, Phoenix markets and PREDICT pools are all readable from one RPC, and a fix is one transaction away. Blinks put that transaction anywhere a link can go.

## Pages

| Page | Route | Question it answers |
| --- | --- | --- |
| Shield (home) | `/` | My Jupiter Perps position is in danger. Top up or deleverage? Live status bar (Solana Mainnet · Alchemy RPC · Jupiter Perps), before → after impact card, build → simulate → sign, Execution Blink, Liquidation Watchdog. |
| Pre-Trade Calculator | `/risk` | Where does my trade get liquidated, what does holding it cost, and how much leverage is safe? Includes the simulated-trade de-risk plan and wallet margin check. |
| pm-AMM Hedge | `/predictions` | Is this PREDICT market mispriced, is there edge left after slippage and fees, and how do I hedge it on perps? |
| How It Works | `/how-it-works` | Plain-language guide: terms, data sources, the math, safety. |
| Live markets | `/markets` | Every feed, live: perp prices, funding, borrow, network status. Linked from the status bar and footer. |

Old links keep working: `/shield` redirects to `/`, and `/?market=…` deep links open `/risk`. An Emergency Rescue link `/?owner=…&position=…` opens the Shield with that position loaded.

## What was built during the hackathon

| Module | Route | What it does |
| --- | --- | --- |
| **Venue abstraction** | `src/lib/venues.ts` | `VenueQuote` = max leverage, maintenance margin (bps), taker fee (bps), hourly carry long/short. The risk engine reads only this shape, so pool venues (**Jupiter Perps**) and orderbook venues (**Phoenix**) use the same math, and adding another Solana venue means writing one fetcher. |
| Perps Liquidation & Funding Risk Engine | `/risk` | Market strip for `SOL/BTC/ETH/JUP/JTO-PERP`. The simulator has a **venue selector** (Jupiter Perps up to 250x with 0.2% maintenance and hourly borrow; Phoenix up to 25–40x with live risk factors and hourly funding). It gives liquidation price before and after carry, distance, net PnL, liquidation-touch odds, safe and vol-adjusted max leverage, a payoff chart, and a verdict: `SAFE BUFFER`, `TIGHT MARGIN — HIGH LIQUIDATION RISK` or `FUNDING DRAG TRAP`. |
| **Liquidation Shield: Add Collateral** | `/` | Finds the wallet's open Jupiter Perps positions **on-chain** by deriving their PDAs and reading them in one `getMultipleAccounts` call over Alchemy. Sizes the USDC top-up that restores a 15% (or vol-adjusted) buffer, and shows **liquidation price before → after** from Jupiter's own quote. It then builds a real `createIncreasePositionMarketRequest` (sizeUsdDelta = 0), **simulates on Alchemy**, and **signs with Phantom/Solflare**. **Load sample mainnet position** pulls a public wallet with a live Jupiter position (re-checked on each request) so anyone can build and simulate the real request; signing still needs the owner. Wallets with no position get a labelled *Simulation Preview* (memo plus a 0-lamport self-transfer) so the flow never breaks. |
| **Liquidation Shield: Auto-Deleverage** | `/` | Real `createDecreasePositionMarketRequest` with `collateralUsdDelta = 0` and `sizeUsdDelta = cut`, encoded from the on-chain IDL (decrease request PDA, idempotent receiving account in the collateral token, ±5% fill guard). The collateral stays in the position, so leverage falls with **no new USDC**. The cut is solved by bisection for the target buffer. Jupiter's API won't quote a cut that keeps collateral (its own transactions withdraw collateral pro rata, which leaves liquidation unchanged), so liquidation-after is a **PerpPulse estimate**: calibrated to Jupiter's current liquidation price, with the cut's share of PnL realised and Jupiter's quoted fees. It is labelled as an estimate in the UI. |
| **Before → After impact card** | `/` | Liquidation price, distance to liquidation vs the 15.0% target, leverage, size, collateral and **exact USDC required** (0 for a deleverage), with the source of every after-number: *Jupiter quote*, *Jupiter fees · PerpPulse liq. estimate* or *PerpPulse estimate*. Shows wallet USDC against what a top-up needs. |
| **Liquidation Watchdog & Alert Rule** | `/` | Threshold: distance to liquidation < 8 / 10 / 12%. Optional Telegram handle and webhook URL, stored in `localStorage` only. **Test Watchdog Alert** evaluates the loaded position, generates an **Emergency Rescue Blink** (live rescue math in the card) and a mobile notification preview. *Arm while this tab is open* re-checks on every 30 s refresh and fires a browser notification plus webhook POST. Honest limits: Telegram auto-delivery needs a bot token (not configured; "Share to Telegram" opens Telegram with the message), and webhook POSTs are `no-cors`, so delivery isn't confirmed in the browser. |
| Solana Action / Blink | `GET/POST /api/actions/hedge`, `/actions.json` | Actions spec v2.4 (`Access-Control-Allow-Origin: *`, `X-Action-Version`, `X-Blockchain-Ids`). With `?owner=…[&position=…]` the GET description carries **live rescue math** for that position. Buttons: **Top Up 15% Buffer**, **Deleverage to Safe Cap**, **Top up custom USDC**. POST `?mode=topup|deleverage&amount=auto|n` with `{ account }` returns a base64 v0 transaction with a **fresh Alchemy blockhash**, built for the signer's own position. The owner is the only signer, so any Blink client can sign and send it. |
| Wallet Margin Check | `/risk` | Live SOL + USDC over Alchemy plus open Jupiter positions, and a **collateral coverage ratio**: `COVERED` ≥ 1.5x, `TIGHT` ≥ 1x, `UNDER-COLLATERALIZED` below. |
| Pre-Trade Risk Guard | `/risk` | Locks max leverage and max collateral at risk in `localStorage`. The simulator marks the guard on the leverage slider and raises **RISK GUARD BREACH** when an edit exceeds it. |
| **PREDICT pm-AMM Execution** | `/predictions` drawer, `POST /api/predict/swap`, `GET/POST /api/actions/predict` | Builds a real pm-AMM `swap` (`usdcToYes` / `usdcToNo`) for the user's wallet with the PREDICT SDK: compute budget (1.4M CU), idempotent YES/NO token accounts, the swap with a **min-output guard** priced from the freshly read pool, and a memo tagging the trade as PerpPulse-routed. **Simulate on Alchemy**, then sign with Phantom/Solflare; the Solscan link appears after sending. The same trade is a **Blink** (Buy YES/NO $5, custom side and amount). The off-chain quote matches the program within 0.1% in mainnet simulation. |
| **PREDICT pm-AMM Scanner** | `/predictions` | Reads every Market account of PREDICT's pm-AMM program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) on mainnet, rescales reserves to now, and prices YES = Φ((y − x)/L_eff). Shows open markets with pool value, model fair value where a perp underlying exists (`$` strikes and relative moves like `SOL -5% by …`), edge and signal; settled markets are counted, not shown. Tradable, modelled markets sort first and the top one opens automatically. Trades execute on PREDICT's program. |
| pm-AMM Execution Analytics | `/predictions` drawer | **Implied probability**, **time-decay liquidity L_eff = L·√(T − t)**, reserves, PREDICT's 2% swap fee, **slippage %** (fee-inclusive), **net edge after slippage**, the size where edge vanishes, break-even size, and **LVR** (`1/(2τ)` of pool value per day). Funded markets use the real on-chain pool; unfunded ones use a labelled hypothetical pool value. |
| **pm-AMM sandbox** | `/predictions` | "How pm-AMM prices your trade": a labelled *Simulation* on a hypothetical pool (depth you choose) showing L_eff = L·√(T − t), fee-inclusive slippage vs time to expiry (interactive chart), price impact, the 2% fee and LVR/day, next to a live line with the real number and size of PREDICT pools. Thin live pools are flagged as *thin pool*, not hidden. |
| Cross-Market Hedge Calculator | `/predictions` drawer | Delta-hedges a prediction position with the opposing perp (bet delta = shares × dP/d ln S) and deep-links **Hedge on Perps →** to `/risk?market=…&side=…&collateral=…&leverage=…&entry=…&target=…&hold=…[&venue=…]`. |
| AI Trade & Risk Brief | `POST /api/brief` | Auto-generated as inputs change. The rules engine computes the verdict, checklist and sizing, and OpenAI (`OPENAI_MODEL`) writes the narrative from those facts. Falls back to rules text. |
| **Wallet sign-in** | header | One app-wide connection (Solana wallet-adapter, Wallet Standard: Phantom, Solflare, Backpack). After connecting, the user signs one free Sign-In With Solana message; `/api/auth/verify` checks the ed25519 signature, domain and freshness. The session lasts 7 days with auto-reconnect, and Shield, Predictions and Wallet check all use that wallet, so signing a transaction is the only prompt. |
| One-click demo | header, `/` | **Try a risky trade** loads a 35x SOL long into the Pre-Trade Calculator; **Load Sample Mainnet Position** loads a public wallet's live Jupiter position into the Shield, so both rescues can be built and simulated. |

### Live data, no mocks

Every number comes from a live source, and each feed shows its status (`live`, `stale since …`, `down`). On failure PerpPulse shows the last good value marked **Stale**, or hides the market. It never substitutes made-up data. The only static inputs are labelled config: venue defaults used until live parameters load, and a per-asset volatility used only if realized vol can't be computed (shown with `*`).

| Source | Used for |
| --- | --- |
| **Solana RPC** (Alchemy → `NEXT_PUBLIC_SOLANA_RPC_URL` → public mainnet) | Slot/TPS/latency; wallet SOL/USDC; **Jupiter Perps position accounts** (PDA reads); **Jupiter custody accounts** (liquidation leverage 500x → 0.2% maintenance); **PREDICT Market accounts**; blockhash, `simulateTransaction`, `sendRawTransaction` |
| **Jupiter Perps API** | SOL/ETH/BTC mark, 24h range, volume, hourly borrow and utilization, open fee; position liquidation price/PnL; the add-collateral **quote** (post-deposit liquidation price) |
| **Phoenix API** (`perp-api.phoenix.trade`) | Hourly funding, open interest, 24h volume, max leverage, maintenance and taker fee per market; 72h funding history; 4h candles for **30-day realized volatility** |
| Jupiter Price v3 / CoinGecko | Spot fallback only |

PREDICT discovery uses `getProgramAccounts`. Alchemy's free tier rate-limits that call for this program, so the next endpoint in the chain answers; the scanner badge says which provider served the data. All other reads, simulation and sends go through Alchemy.

### The math

- **Liquidation (isolated):** long `P = (entry − C/size)/(1 − mmr)`, short `P = (entry + C/size)/(1 + mmr)`, with `mmr` from the venue (Jupiter: `1/500` from the custody account; Phoenix: `riskFactors.maintenance / maxLeverage`). Carry paid over the hold drains collateral.
- **Carry:** pool venues charge an hourly borrow fee to every position; orderbook funding is directional (longs pay a positive rate).
- **Liquidation-touch probability:** driftless GBM reflection, `2·N(−|ln(liq/entry)| / σ√T)`.
- **Exact de-risk:** for buffer `d`, `k = 1−(1−d)(1−mmr)` (long) or `(1+d)(1+mmr)−1` (short); required collateral = `N·(k + max(0, carry/h)·hours)`. For a live Jupiter position the top-up is `(liq − target)·size_tokens`, where target = mark·(1 ∓ d). Jupiter's quote confirms it: the "Shield to 15%" amount lands at 15.0% in testing.
- **Prediction fair value:** close markets `N(d₂)`, touch markets `2·N(−|ln(K/S)|/σ√T)`, on the live mark and 30d realized vol. Relative markets (`SOL -5% by …`) set `K = mark·(1 + move)`; this is approximate because the creation reference price is not stored on-chain, and the model note says so. Markets with no perp underlying show **NO QUANT MODEL**.

### pm-AMM (PREDICT)

`src/lib/pm-amm.ts` implements the dynamic pm-AMM (Moallemi & Robinson, Paradigm 2024) as deployed by PREDICT:

- Invariant `(y−x)·Φ(u) + L_eff·φ(u) − y = 0`, `u = (y−x)/L_eff`, `L_eff = L₀·√(T−t)`. Price `P = Φ(u)`; pool value `V = L_eff·φ(u)`.
- `poolFromChain` builds the pool from the on-chain Market account (reserves rescaled from the last accrual to now).
- `quoteTrade(pool, side, usdc, feeBps)` routes through complete sets after PREDICT's 2% fee and solves the invariant exactly. `edgeAfterSlippage`, `maxSizeBeforeEdgeVanishes` (fee-aware closed form), `breakEvenSize`, and `lvrRisk` (expected LVR `V/(2(T−t))`).

Why pm-AMM over an order book, LMSR or constant product for outcome tokens: liquidity decays with √(T−t), so LP losses to informed flow stay a constant share of pool value per unit time instead of spiking at expiry. That is the quantity the LVR panel makes visible.

## Hackathon build log

Built during the Solana Perps & Prediction Markets Hackathon (submission deadline December 8, 2026). All of the following is new in this build:

1. **Auto-Deleverage rescue mode:** `createDecreasePositionMarketRequest` (collateralUsdDelta = 0) with bisection sizing to the buffer, alongside the existing Add Collateral mode; Before → After impact card with exact USDC required.
2. **Liquidation Watchdog + Emergency Rescue Blink:** 8 / 10 / 12% alert rule, Telegram handle and webhook in localStorage, mobile message preview, in-tab arming with browser notifications.
3. **Shield-first UI:** the Shield is the landing page with a live status bar (Solana Mainnet · Alchemy RPC · Jupiter Perps) and Live / Stale / Simulation Preview badges.
4. **PREDICT pm-AMM execution:** real `swap` transactions (USDC → YES/NO) with min-output guard and PerpPulse memo, simulate → sign, plus a PREDICT trade Blink.
5. **On-chain PREDICT reader + pm-AMM analytics:** L_eff = L·√(T − t), fee-aware slippage, net edge, break-even size, LVR.
6. **Jupiter Perps position scanner + `createIncreasePositionMarketRequest` (sizeUsdDelta = 0)** collateral top-up, liquidation before → after from Jupiter's quote, sample mainnet position for judges.
7. **Solana Actions / Blinks:** `/api/actions/hedge`, `/api/actions/predict`, `/actions.json`, with Alchemy simulation and send.
8. **Venue abstraction:** Jupiter Perps + Phoenix behind one `VenueQuote`.
9. **Cross-market delta hedge** from a prediction position to the opposite perp.
10. **Pre-Trade Risk Guard** and 30-day realized-vol liquidation odds.
11. **Multi-page UI:** Shield, Pre-Trade Calculator, pm-AMM Hedge, How It Works, Live markets.

Verified against mainnet with Alchemy `simulateTransaction`:

- PREDICT swap, YES and NO: OK, about 680k CU, quote within 0.1% of the program.
- Jupiter add-collateral on a live SOL short: OK, about 140k CU; Jupiter's quote confirms the 15% buffer.
- Jupiter auto-deleverage (`createDecreasePositionMarketRequest`): OK on a live SOL short (about 153k CU, USDC receiving account) and a live SOL long (about 166k CU, wSOL receiving account).
- No-position preview: OK, about 51k CU.

## Setup

Requires Node 22+.

```bash
cd perppulse
npm install
cp .env.example .env.local   # then fill in your keys
npm run dev                  # http://localhost:3000
```

```env
ALCHEMY_SOLANA_RPC_URL=https://solana-mainnet.g.alchemy.com/v2/your_key
COINGECKO_DEMO_API_KEY=CG-your_demo_key
# optional
NEXT_PUBLIC_SOLANA_RPC_URL=
OPENAI_API_KEY=
OPENAI_MODEL=gpt-6.2-sol
```

```bash
npm run lint        # ESLint (next/core-web-vitals + TypeScript)
npm run build       # production build (type-checks)
```

## Project layout

```
src/
  app/
    page.tsx (Shield), risk/, predictions/, how-it-works/, markets/ (live feeds), shield/ (redirect to /)
    actions.json/route.ts           Solana Actions rules
    api/actions/hedge/route.ts      Liquidation Shield Blink (GET metadata, POST transaction)
    api/actions/predict/route.ts    PREDICT pm-AMM trade Blink
    api/predict/swap/route.ts       PREDICT pm-AMM swap transaction builder
    api/jupiter/sample/route.ts     Live sample mainnet position for the Shield demo
    api/jupiter/positions/route.ts  On-chain Jupiter positions + both rescues sized + post-rescue quote
    api/auth/verify/route.ts        Sign-In With Solana signature check
    api/tx/simulate|send/route.ts   Alchemy simulateTransaction / sendRawTransaction
    api/markets|predictions|network|wallet|brief/route.ts
  lib/
    venues.ts            Venue abstraction (Jupiter Perps, Phoenix)
    perps-data.ts        Jupiter + Phoenix aggregation, realized vol, last-good fallback
    jupiter-perps.ts     PDAs, position decode, custody limits, increase/decrease request encoders, deleverage sizing
    shield-exec.ts       Position → top-up or deleverage → transaction (+ preview for wallets without a position)
    shield-types.ts      Client-safe rescue shapes and Blink URL helpers
    client-hooks.ts      Hydration-safe origin / clock / localStorage hooks
    shield-tx.ts         Preview tx, simulate, send
    shield-plan.ts       Blink query → simulated position and de-risk plan
    predictions-data.ts  PREDICT pm-AMM markets read on-chain
    predict-swap.ts      PREDICT pm-AMM swap builder (SDK buildSwap + ATAs + min-out guard + memo)
    predictions-model.ts Fair value and delta (shared client/server)
    pm-amm.ts            pm-AMM invariant, on-chain pool, fee-aware quotes, edge, LVR
    risk.ts              Liquidation, carry, verdict and sizing engine
    brief.ts             Rules-engine brief + OpenAI narration
    solana.ts            RPC endpoint chain, network status, balances
```

Analytics and user-signed transactions only. Not financial advice.
