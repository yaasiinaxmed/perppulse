// Records the live app scenes (production by default), synced to voiceover word timestamps.
// Usage: node video/scripts/record.mjs [shield|pmamm ...]
//   shield = Shield + Simulate + Watchdog clips (one continuous browser session, three clips)
//   pmamm  = pm-AMM Hedge clip
// APP_URL defaults to https://perppulse.yasinahmed.xyz; RESOLVE="host:443:ip" pins DNS if a network blocks an edge IP.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { Recorder, clickOn, hoverOn, smoothScroll } from "./lib/recorder.mjs";
import { VIDEO_ROOT, voDuration, wordAt } from "./lib/vo.mjs";
import { APP, CHROME_ARGS } from "./lib/live.mjs";
import { OFFSETS } from "./lib/timeline.mjs";

const CACHE = path.join(VIDEO_ROOT, ".cache");
const CLIPS = path.join(CACHE, "clips");
fs.mkdirSync(CLIPS, { recursive: true });
const only = process.argv.slice(2);
const want = (name) => only.length === 0 || only.includes(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1440×810 CSS px at 4/3 device scale = crisp 1920×1080 frames with app text at a readable size.
const browser = await chromium.launch({ channel: "chrome", headless: true, args: CHROME_ARGS });
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3, colorScheme: "dark" });
  await ctx.addInitScript({ path: path.join(import.meta.dirname, "studio.js") });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("  pageerror:", e.message.slice(0, 160)));
  return page;
}

/** Scene helpers bound to one page + voiceover segment. */
function director(page, seg) {
  const off = OFFSETS[seg];
  let rec;
  const w = (re, nth = 0, fallback = NaN) => wordAt(seg, re, nth, fallback);
  return {
    w,
    begin(name) {
      rec = new Recorder(page, path.join(CACHE, `frames-${name}`));
      return rec.start();
    },
    get rec() {
      return rec;
    },
    /** Wait until voiceover time `t` (seconds into the line). */
    at: (t) => rec.at(t + off),
    hl: (text, mode = "card", nth = 0) =>
      page.evaluate(([t, m, n]) => window.__studio.highlight(window.__studio.find(t, m, n)), [text, mode, nth]),
    clear: () => page.evaluate(() => window.__studio.clearHighlights()),
    hover: async (text, nth = 0) => {
      const box = await page.evaluate(([t, n]) => {
        const e = window.__studio.find(t, "el", n);
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return { x: r.left + Math.min(r.width / 2, 120), y: r.top + r.height / 2 };
      }, [text, nth]);
      if (box) await page.mouse.move(box.x, box.y, { steps: 24 });
    },
    scrollTo: async (text, pad = 90, duration = 1000, mode = "card") => {
      const top = await page.evaluate(([t, p, m]) => window.__studio.yOf(window.__studio.find(t, m), p), [text, pad, mode]);
      await smoothScroll(page, { top, duration });
    },
    finish: async (name, minDur) => {
      await rec.stop();
      const d = rec.encode(path.join(CLIPS, `${name}.mp4`), minDur);
      console.log(`${name} clip: ${d.toFixed(2)}s`);
    },
  };
}

// ---- Shield → Simulate → Watchdog (one live session on the sample position) ----------------------
async function shieldScenes() {
  const page = await newPage();
  await page.goto(`${APP}/`, { waitUntil: "domcontentloaded" });
  // First visit auto-loads the public sample position and Jupiter's quote for it.
  await page.getByText(/Jupiter quote/i).first().waitFor({ timeout: 90_000 });
  await sleep(1500);
  await page.mouse.move(1150, 620);

  // ---------------- Shield ----------------
  {
    const d = director(page, "shield");
    await d.begin("shield");
    await d.at(d.w(/^Solana/i) - 0.2);
    await d.hl("Alchemy RPC");
    await d.hover("Solana Mainnet");
    await d.at(d.w(/^Alchemy/i));
    await d.hover("Alchemy RPC");
    await d.at(d.w(/^indexer/i));
    await d.hover("Jupiter Perps Live");
    await d.at(d.w(/^public/i) - 0.3);
    await d.clear();
    await d.hl("to liq");
    await d.hover("to liq");
    await d.at(d.w(/^liquidation/i) + 0.4);
    await d.hl("Sample wallet");
    await d.at(d.w(/^Add/i) - 0.7);
    await d.clear();
    await d.scrollTo("Rescue engine", 70, 1000, "el");
    await clickOn(page, page.getByRole("tab", { name: /Add Collateral/ }), { steps: 20 });
    await d.at(d.w(/^exact/i));
    await d.hl("Exact USDC required");
    await d.hover("Exact USDC required");
    await d.at(d.w(/^(15|fifteen)/i));
    await d.hover("Distance to liq");
    await d.at(d.w(/^Jup/i));
    await d.clear();
    await d.hl("Jupiter quote");
    await d.hover("Liquidation price");
    await d.at(d.w(/^switch/i) - 0.2);
    await d.clear();
    await clickOn(page, page.getByRole("tab", { name: /Auto-Deleverage/ }), { steps: 22 });
    await d.rec.cut(async () => {
      await page.getByText(/liq\. estimate/i).first().waitFor({ timeout: 60_000 });
      await sleep(300);
    });
    await d.at(d.w(/^trim/i));
    await d.hl("Liquidation price");
    await d.hover("Position size");
    await d.at(d.w(/^zero/i) - 0.3);
    await d.clear();
    await d.hl("Exact USDC required");
    await d.hover("Exact USDC required");
    await d.at(voDuration("shield") + 0.7);
    await d.finish("shield", OFFSETS.shield + voDuration("shield") + 0.9);
  }

  // ---------------- Simulate ----------------
  {
    const d = director(page, "simulate");
    await page.evaluate(() => window.__studio.clearHighlights());
    await d.begin("simulate");
    const build = page.getByRole("button", { name: /Build & simulate/ });
    await d.at(d.w(/^click/i) - 0.3);
    await clickOn(page, build, { steps: 26 });
    const result = () => page.getByText(/Simulation succeeded|Simulation failed/).first().waitFor({ timeout: 90_000 });
    const succeedsAt = d.w(/^succeed/i, 0, 7.5);
    const ok = await Promise.race([result().then(() => true), sleep(Math.max(0, (succeedsAt - 1.2 + OFFSETS.simulate - d.rec.vt) * 1000)).then(() => false)]);
    if (!ok) await d.rec.cut(result);
    await d.at(d.w(/^real/i));
    await smoothScroll(page, { top: await page.evaluate(() => window.scrollY + 300), duration: 1000 });
    await d.hl("Decrease request");
    await d.hover("Decrease request");
    await d.at(d.w(/^simulates/i));
    await d.hover("ComputeBudget");
    await d.at(succeedsAt - 0.2);
    await d.clear();
    await d.hl("Simulation succeeded");
    await d.hover("Simulation succeeded");
    await d.at(d.w(/^Connect/i) - 0.2);
    await d.clear();
    await d.hl("Connect wallet to sign");
    await d.hover("Connect wallet to sign");
    await d.at(voDuration("simulate") + 0.6);
    await d.finish("simulate", OFFSETS.simulate + voDuration("simulate") + 0.8);
  }

  // ---------------- Watchdog ----------------
  {
    const d = director(page, "watchdog");
    await page.evaluate(() => window.__studio.clearHighlights());
    await d.begin("watchdog");
    await d.at(-0.4);
    await d.scrollTo("Liquidation Watchdog", 70, 1100, "el");
    await d.at(d.w(/^fires/i) - 0.2);
    await clickOn(page, page.getByRole("button", { name: "12%", exact: true }), { steps: 22 });
    await d.at(d.w(/^threshold/i) - 0.3);
    await clickOn(page, page.getByRole("button", { name: /Test Watchdog Alert/ }), { steps: 18 });
    await sleep(250);
    // The alert panel makes the page taller; bring the whole card into view.
    await d.scrollTo("Liquidation Watchdog", 64, 800, "el");
    await d.hl("Triggered");
    await d.at(d.w(/^Emergency/i) - 0.1);
    await d.clear();
    await d.hl("https://dial.to");
    await d.hover("https://dial.to");
    await d.at(d.w(/^mobile/i) - 0.1);
    await d.clear();
    await d.hl("PerpPulse Watchdog ·");
    await d.hover("Sign Emergency Rescue");
    await d.at(d.w(/^Telegram/i) - 0.2);
    await d.clear();
    await d.hl("Share to Telegram");
    await d.hover("Share to Telegram");
    await d.at(d.w(/^webhook/i));
    await d.hl("Send to webhook");
    await d.hover("Send to webhook");
    await d.at(voDuration("watchdog") + 0.9);
    await d.finish("watchdog", OFFSETS.watchdog + voDuration("watchdog") + 1.1);
  }
  await page.context().close();
}

// ---- pm-AMM Hedge ------------------------------------------------------------------------------
async function pmamm() {
  const page = await newPage();
  await page.goto(`${APP}/predictions`, { waitUntil: "domcontentloaded" });
  await page.getByText("How pm-AMM prices your trade").waitFor({ timeout: 90_000 });
  await page.locator("[aria-expanded]").first().waitFor({ timeout: 90_000 });
  await sleep(2500);
  await page.mouse.move(1100, 560);
  const d = director(page, "pmamm");
  await d.begin("pmamm");
  const time = (label) => page.getByRole("button", { name: label, exact: true }).first();

  await d.at(0.2);
  await d.scrollTo("How pm-AMM prices your trade", 80, 1400);
  await d.at(d.w(/^shrinks/i) - 0.2);
  await clickOn(page, time("30d"), { steps: 18 });
  await d.at(d.w(/^liquidity/i));
  await clickOn(page, time("7d"), { steps: 12 });
  await d.at(d.w(/^expiry/i) - 0.1);
  await clickOn(page, time("1d"), { steps: 12 });
  await d.at(d.w(/^same/i) - 0.1);
  await clickOn(page, time("6h"), { steps: 12 });
  await d.at(d.w(/^slippage/i) - 0.2);
  await clickOn(page, time("1h"), { steps: 12 });
  await d.hl("vs 50");
  await d.at(d.w(/^every/i) - 0.2);
  await d.clear();
  const chart = await page.locator('svg[aria-label^="Slippage for the chosen trade size"]').boundingBox();
  if (chart) {
    await page.mouse.move(chart.x + chart.width * 0.1, chart.y + chart.height * 0.6, { steps: 14 });
    await page.mouse.move(chart.x + chart.width * 0.97, chart.y + chart.height * 0.4, { steps: 46 });
  }
  await d.at(d.w(/^prices/i) - 0.2);
  await d.hl("of 30d liquidity");
  await d.hover("of 30d liquidity");
  await d.at(d.w(/^trades/i) - 0.7);
  await d.clear();
  if (await page.getByText("Trade on PREDICT pm-AMM").count()) {
    await d.scrollTo("Trade on PREDICT pm-AMM", 110, 1100);
    await d.hl("Trade on PREDICT pm-AMM");
    await d.hover("Quote & build");
  }
  await d.at(d.w(/^hedges/i) - 0.9);
  await d.clear();
  const solRow = page.locator("[aria-expanded]").filter({ hasText: /SOL|BTC|ETH/ }).first();
  if (await solRow.count()) {
    if ((await solRow.getAttribute("aria-expanded")) !== "true") await clickOn(page, solRow, { steps: 20 });
    await d.rec.cut(async () => {
      await page.getByText("Cross-Market Hedge Calculator").first().waitFor({ timeout: 60_000 });
      await sleep(400);
    });
    await d.scrollTo("Cross-Market Hedge Calculator", 110, 1000);
    await d.hl("Cross-Market Hedge Calculator");
    await d.hover("Hedge on Perps");
  }
  await d.at(voDuration("pmamm") + 0.9);
  await d.finish("pmamm", OFFSETS.pmamm + voDuration("pmamm") + 1.1);
  await page.context().close();
}

try {
  if (want("shield")) await shieldScenes();
  if (want("pmamm")) await pmamm();
} finally {
  await browser.close();
}
