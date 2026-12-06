# PerpPulse demo video

A ~2:15 hackathon demo built entirely from code. It has an AI voiceover, motion-graphics intro, chapter cards and outro, live screen recordings of the deployed app synced to the narration, burned-in captions and a synthesized music bed.

**Output:** `video/out/PerpPulse-demo.mp4` (1080p30, H.264/AAC, −14 LUFS), plus `PerpPulse-demo-no-music.mp4` and `captions.srt`.

| Scene | What's on screen | Source |
| --- | --- | --- |
| Intro | Real Jupiter Perps positions (read at render time) float in; the closest-to-liquidation distance is named; "How much collateral? How much size to cut?"; logo reveal | `scenes/motion.html` (intro) |
| Chapter 1: Liquidation Shield | Chapter card | `scenes/motion.html` (chapter) |
| Shield | Status bar (Solana Mainnet · Alchemy RPC · Jupiter Perps Live), the live sample position, Add Collateral Before → After with the Jupiter quote, then Auto-Deleverage with $0 USDC | live recording |
| Simulate | Build & simulate → the real Jupiter decrease request, sized compute budget, *Simulation succeeded* on Alchemy, "Connect wallet to sign" | live recording |
| Chapter 2: Watchdog & Blinks | Chapter card | `scenes/motion.html` (chapter) |
| Watchdog | 12% threshold → Test Watchdog Alert → TRIGGERED, Emergency Rescue Blink, mobile preview, Telegram/webhook delivery | live recording |
| Blink | The live Solana Action rendered as a Blink card: GET response, Actions headers, both buttons, and each POST's transaction simulated on Alchemy (real CU counts) | `scenes/motion.html` (blink) |
| Chapter 3: pm-AMM Hedge | Chapter card | `scenes/motion.html` (chapter) |
| pm-AMM | Time-to-expiry 30d → 1h on the sandbox (slippage explodes), crosshair over the curve, PREDICT trade panel, Cross-Market Hedge on the opposite perp | live recording |
| Outro | Stack badges, "Rescue before the wick", CTA + links | `scenes/motion.html` (outro) |

**No fake data:** the intro cards, the Blink card and its CU numbers are fetched from the deployed app when the scenes render. The sandbox pool in the pm-AMM scene carries the app's own "Simulation · hypothetical pool" label.

## Re-render

Needs Node 22+, ffmpeg, Google Chrome, and `OPENAI_API_KEY` in the repo's `.env.local` (voiceover only).

```bash
cd video && npm install && cd ..
node video/scripts/voiceover.mjs        # OpenAI TTS (gpt-4o-mini-tts, voice "cedar") + Whisper word timings
node video/scripts/record.mjs           # shield, simulate, watchdog, pmamm (synced to voiceover words)
node video/scripts/render-motion.mjs    # intro, chapter1-3, blink, outro (live data at render time)
node video/scripts/build.mjs            # crossfades, voiceover, ducked music, captions → video/out/
```

- **Target app:** `APP_URL` (default `https://perppulse.yasinahmed.xyz`). On a network that can't reach some Vercel edge IPs, pin DNS with `RESOLVE=perppulse.yasinahmed.xyz:443:76.76.21.21` (applies to both curl and the recording browser).
- **Script:** edit `script.json`, then rerun `voiceover.mjs` with `FORCE=1`, then record/render/build. `VO_VOICE=onyx` changes the voice.
- **Outro links:** `OUTRO_URL="your-domain · github.com/you/perppulse"`.
- **Live data:** positions move, so re-recording gives different numbers; that's expected.
