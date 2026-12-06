# PerpPulse: Submission Kit

Solana Perps & Prediction Markets Hackathon · deadline **Tuesday, December 8, 2026, 4:00 PM ET**.
Wedge: **Trading: Bots, Agents & Execution Blinks**.

- Live app: https://perppulse.yasinahmed.xyz (mirror: https://perppulse.vercel.app)
- Repo: https://github.com/yaasiinaxmed/perppulse
- Demo video: https://youtu.be/8HxNu_ElWpA (2:15, rendered from code in [`video/`](video/README.md): AI voiceover, live recordings of the deployed app, captions)

---

## Short description (≤ 280 chars)

PerpPulse is an autonomous liquidation shield for Jupiter Perps. It reads your position from Solana, then rescues it to a 15% buffer in one signature or one Blink: top up the exact USDC, or auto-deleverage with no new money. Every rescue simulates on Alchemy first.

## Full description

**Problem.** Leveraged traders find out they're close to liquidation when it's too late. Working out "how much collateral, or how much size to cut" under stress is slow and error-prone, and acting on it means leaving wherever you are.

**What PerpPulse does.**

1. **Reads the real position.** It derives the wallet's Jupiter Perps position PDAs and decodes them in one `getMultipleAccounts` call over Alchemy RPC. No indexer, no mock data. Liquidation price and mark come from Jupiter.
2. **Sizes two rescues to a safe buffer** (15%, or a volatility-adjusted level):
   - **Add Collateral:** `createIncreasePositionMarketRequest` with `sizeUsdDelta = 0`. The after-liquidation price comes from Jupiter's own quote.
   - **Auto-Deleverage:** `createDecreasePositionMarketRequest` with `collateralUsdDelta = 0`. Size is trimmed and the collateral stays, so leverage falls with **zero new USDC**. The cut is solved by bisection. Jupiter's API doesn't quote this case (its own transactions withdraw collateral pro rata, which leaves liquidation unchanged), so the after-price is a labelled PerpPulse estimate, calibrated to Jupiter's current liquidation price and using Jupiter's quoted fees.
3. **Before → After impact card:** liquidation price, distance vs the 15.0% target, leverage, size, collateral and the **exact USDC required**, with the source of every number.
4. **One click to build and simulate:** the real, unsigned v0 transaction gets a fresh Alchemy blockhash and is checked with Alchemy `simulateTransaction`. The user then signs with Phantom, Solflare or Backpack. Sign-In With Solana is built into Connect Wallet.
5. **Execution Blink** (Solana Actions v2.4, `actions.json`). The card carries live rescue math, with **Top Up 15% Buffer** and **Deleverage to Safe Cap** buttons. POST returns a base64 transaction for the signer's own position.
6. **Liquidation Watchdog:** alert at distance < 8 / 10 / 12%. It generates an **Emergency Rescue Blink** and a mobile message preview, and can be armed in the tab (browser notification plus webhook). Telegram handle and webhook are stored locally.
7. **One click away:**
   - **Pre-Trade Calculator:** liquidation odds from 30-day realised volatility, carry, safe leverage, Risk Guard.
   - **pm-AMM Hedge:** PREDICT pm-AMM markets read on-chain, priced with the invariant P = Φ((y − x)/L_eff) and time-decaying liquidity L_eff = L·√(T − t), with fees, slippage, LVR, a one-signature PREDICT swap, and a cross-market hedge on the opposite perp.

**Why Solana.** Sub-second slots and sub-cent fees make "rescue now" practical. Jupiter Perps positions, PREDICT pools and balances are all readable from one RPC, and Blinks put the rescue transaction anywhere a link can go: a phone notification, a chat, a tweet.

**Verified on mainnet (Alchemy `simulateTransaction`, live positions):**

- Add-collateral request on a live SOL short: OK, ~138–141k CU. Jupiter's quote confirms ≥ 15% after the top-up.
- Auto-deleverage request on a live SOL short: OK, ~150–153k CU (USDC receiving account). On a live SOL long: ~166k CU (wSOL receiving account).
- PREDICT pm-AMM swap (YES and NO): OK, ~680k CU in-program. The off-chain quote matches the program within 0.1%.
- Blink endpoints return `Access-Control-Allow-Origin: *`, `X-Action-Version: 2.4` and `X-Blockchain-Ids` on GET, POST and OPTIONS.

**Honest limits.**

- Signing and keeper fulfilment on the sample wallets can't be shown: they're public wallets we don't own, so the demo simulates.
- The deleverage after-price is an estimate (labelled as one).
- Telegram auto-delivery needs a bot token, which isn't configured; the app offers "Share to Telegram" instead.
- Live PREDICT pools are thin today (largest ≈ $3). The pm-AMM sandbox shows the same math at realistic depth and is labelled "Simulation".

**Stack.**
- Next.js 16, React 19, TypeScript, Tailwind v4.
- `@solana/web3.js` and wallet-adapter (Wallet Standard), `@pm-amm/sdk`.
- Alchemy Solana RPC; OpenAI for the trade-brief narration only.

---

## Demo script (≈ 110 s)

Record at 1440×900, dark mode. Open the deployed URL in a fresh browser window: the sample position loads by itself.

| Time | Screen | Say |
| --- | --- | --- |
| 0:00–0:10 | `/` loads. Status bar: *Solana Mainnet · Alchemy RPC · Jupiter Perps Live* | "PerpPulse is an autonomous liquidation shield for Jupiter Perps. Everything here is live Solana mainnet over Alchemy." |
| 0:10–0:25 | Sample position card: SOL short, ~6% to liquidation (red) | "This is a real open position from a public wallet, read straight from chain. It's about six percent from liquidation." |
| 0:25–0:45 | Add Collateral tab → Before → After card (green *Jupiter quote* badge) | "PerpPulse sizes the exact USDC to push liquidation to a 15% buffer. Jupiter's own quote confirms the new liquidation price, and here's the exact USDC required." |
| 0:45–1:00 | Click **Auto-Deleverage** | "Or rescue it with no new money: trim size and keep the collateral, so leverage drops. This is a real createDecreasePositionMarketRequest." |
| 1:00–1:15 | Click **Build & simulate** → *Simulation succeeded · ~150k CU · alchemy* | "One click builds the real Jupiter request with a fresh blockhash and simulates it on Alchemy. It succeeds. With your own wallet, you'd sign right here." |
| 1:15–1:30 | Watchdog: pick 12%, **Test Watchdog Alert** → TRIGGERED + phone preview | "The watchdog fires under your threshold and generates an Emergency Rescue Blink, so you can rescue from your phone." |
| 1:30–1:40 | **Open Blink** (dial.to) showing *Top Up 15% Buffer* / *Deleverage to Safe Cap* | "That Blink carries the live rescue math, and either button returns a signable transaction." |
| 1:40–1:52 | Nav → **pm-AMM Hedge**, drag the time to 1h, hover the curve | "And for prediction markets: PREDICT's pm-AMM shrinks liquidity toward expiry, so slippage explodes. We price that, trade it in one signature, and hedge it on the opposite perp." |
| 1:52–1:55 | Back to `/` | "PerpPulse. Rescue before the wick." |

**Recording tips.** Do one dry run first so APIs are warm. If the sample position's distance changes, read the number on screen rather than the script's. Keep the cursor still while the simulation runs.

---

## Pre-submission checklist

- [x] Deployed over HTTPS with `ALCHEMY_SOLANA_RPC_URL` (server-only) set in the host's env; `/api/network` shows `provider: alchemy`
- [x] `https://perppulse.yasinahmed.xyz/actions.json` and `/api/actions/hedge?owner=AhHdYm4exzexzUdndkUoj9SQUGq3PA1ruFhTQD5LEKQ7` return the Actions headers
- [ ] Blink opens on dial.to from the deployed domain
- [x] Public repo: no `.env.local`, README has the live URL and the video link
- [x] Video uploaded: https://youtu.be/8HxNu_ElWpA
- [ ] Submitted before Dec 8, 4:00 PM ET (edits are allowed until close)
