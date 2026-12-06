// Renders the motion-graphics scenes frame-by-frame (deterministic) and encodes 30fps clips.
// Intro cards and the Blink card are filled with LIVE data from the deployed app at render time.
// Usage: node video/scripts/render-motion.mjs [intro|chapter1|chapter2|chapter3|blink|outro]
//        OUTRO_URL="your-domain · github.com/you/perppulse"  RESOLVE="host:443:ip" (optional DNS pin)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { VIDEO_ROOT, wordAt, voDuration } from "./lib/vo.mjs";
import { HOST, request, sampleOwners } from "./lib/live.mjs";
import { OFFSETS } from "./lib/timeline.mjs";

const FPS = 30;
const CLIPS = path.join(VIDEO_ROOT, ".cache", "clips");
fs.mkdirSync(CLIPS, { recursive: true });

export const CHAPTERS = {
  chapter1: { vo: "ch1", step: 1, title: "Liquidation Shield", subtitle: "Read the real position · size the rescue · simulate on Alchemy" },
  chapter2: { vo: "ch2", step: 2, title: "Watchdog &amp; Blinks", subtitle: "Alerts that carry a one-signature Emergency Rescue" },
  chapter3: { vo: "ch3", step: 3, title: "pm-AMM Hedge", subtitle: "Time-decaying liquidity, priced and hedged on the opposite perp" },
};
const round1 = (x) => Math.round(x * 10) / 10;
const durations = {
  intro: () => round1(OFFSETS.intro + voDuration("hook") + 1.7),
  blink: () => round1(OFFSETS.blink + voDuration("blink") + 1.2),
  outro: () => round1(OFFSETS.outro + voDuration("outro") + 2.0),
  chapter: (s) => round1(voDuration(CHAPTERS[s].vo) + OFFSETS.chapter + 0.75),
};
export const sceneDuration = (s) => (CHAPTERS[s] ? durations.chapter(s) : durations[s]());

function livePositions() {
  const out = [];
  for (const owner of sampleOwners()) {
    const { json } = request(`/api/jupiter/positions?owner=${owner}`);
    for (const p of json?.positions ?? []) if (Number.isFinite(p.distancePct)) out.push(p);
  }
  if (!out.length) throw new Error("No live sample positions returned; is APP_URL reachable?");
  // Closest to liquidation first, so the most at-risk cards sit nearest the centre.
  return out.sort((a, b) => a.distancePct - b.distancePct);
}

function liveBlink() {
  const owner = sampleOwners()[0];
  const get = request(`/api/actions/hedge?owner=${owner}&buffer=0.15`);
  if (get.status !== 200 || get.json?.type !== "action") throw new Error(`Action GET failed (${get.status})`);
  const sims = {};
  for (const mode of ["topup", "deleverage"]) {
    const href = get.json.links.actions.find((a) => a.href.includes(`mode=${mode}`) && a.href.includes("amount=auto")).href;
    const post = request(href, { method: "POST", body: { account: owner } });
    if (!post.json?.transaction) throw new Error(`Action POST ${mode} failed: ${JSON.stringify(post.json)}`);
    const sim = request("/api/tx/simulate", { method: "POST", body: { transaction: post.json.transaction } });
    if (!sim.json?.ok) throw new Error(`Simulation ${mode} failed: ${JSON.stringify(sim.json)}`);
    sims[mode] = { units: sim.json.unitsConsumed };
  }
  const h = get.headers;
  return {
    owner,
    host: HOST,
    action: get.json,
    sims,
    headers: [
      ["Access-Control-Allow-Origin", h["access-control-allow-origin"]],
      ["X-Action-Version", h["x-action-version"]],
      ["X-Blockchain-Ids", h["x-blockchain-ids"]],
    ].filter((x) => x[1]),
  };
}

function timings(scene) {
  const end = sceneDuration(scene);
  if (CHAPTERS[scene]) {
    const c = CHAPTERS[scene];
    return { step: c.step, title: c.title, subtitle: c.subtitle, end };
  }
  const o = OFFSETS[scene];
  if (scene === "intro") {
    const w = (re, n = 0) => wordAt("hook", re, n) + o;
    const now = new Date();
    return {
      seconds: w(/^seconds/i),
      real: w(/^real/i),
      few: w(/^few/i),
      wick: w(/^wick/i),
      collateral: w(/^collateral/i),
      size: w(/^size/i),
      meet: w(/^Meet/i),
      autonomous: w(/^autonomous/i),
      live2: w(/^live/i, 1),
      end,
      positions: livePositions(),
      readAt: `${now.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).toUpperCase()} · ${now.toISOString().slice(11, 16)} UTC`,
    };
  }
  if (scene === "blink") {
    const w = (re, n = 0) => wordAt("blink", re, n) + o;
    return { top: w(/^top/i), deleverage: w(/^deleverage/i), signable: w(/^signable/i), end, ...liveBlink() };
  }
  const w = (re, n = 0) => wordAt("outro", re, n) + o;
  return {
    next: w(/^Next/i),
    typescript: w(/^TypeScript/i),
    solana: w(/^Solana/i),
    jupiter: w(/^Jup/i),
    alchemy: w(/^Alchemy/i),
    brand: w(/^P[eu]rp/i),
    rescue: w(/^Rescue/i),
    wick: w(/^wick/i),
    try: w(/^Try/i),
    end,
    url: process.env.OUTRO_URL || `${HOST} · github.com/yaasiinaxmed/perppulse`,
  };
}

async function render(scene) {
  const duration = sceneDuration(scene);
  const vo = voDuration(CHAPTERS[scene] ? CHAPTERS[scene].vo : scene === "intro" ? "hook" : scene);
  const off = CHAPTERS[scene] ? OFFSETS.chapter : OFFSETS[scene];
  if (vo + off > duration) console.warn(`  ⚠ ${scene}: voiceover (${vo.toFixed(1)}s) overruns the scene`);
  const T = timings(scene);
  const framesDir = path.join(VIDEO_ROOT, ".cache", `frames-${scene}`);
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--allow-file-access-from-files"] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log("  pageerror:", e.message));
  await page.addInitScript((t) => (window.__T = t), T);
  await page.goto(`file://${path.join(VIDEO_ROOT, "scenes", "motion.html")}?scene=${scene}`);
  await page.waitForFunction(() => window.__ready);
  await page.evaluate(() => window.__ready);
  await page.waitForTimeout(500);

  const total = Math.round(duration * FPS);
  for (let i = 0; i < total; i++) {
    await page.evaluate((t) => window.renderAt(t), i / FPS);
    await page.screenshot({ path: path.join(framesDir, `f${String(i).padStart(5, "0")}.jpg`), type: "jpeg", quality: 94 });
    if (i % 150 === 0) process.stdout.write(`  ${scene} ${i}/${total}\r`);
  }
  await browser.close();
  const out = path.join(CLIPS, `${scene}.mp4`);
  execFileSync("ffmpeg", ["-y", "-v", "error", "-framerate", String(FPS), "-i", path.join(framesDir, "f%05d.jpg"),
    "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]);
  console.log(`${scene} clip: ${duration}s → ${path.relative(VIDEO_ROOT, out)}`);
}

const scenes = process.argv.slice(2).length ? process.argv.slice(2) : ["intro", "chapter1", "chapter2", "chapter3", "blink", "outro"];
for (const s of scenes) await render(s);
