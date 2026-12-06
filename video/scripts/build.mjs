// Assembles the final ad: scene clips + crossfades + holds, voiceover, music bed, burned-in captions.
// Usage: node video/scripts/build.mjs        → video/out/PerpPulse-demo.mp4 (+ -no-music variant)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { VIDEO_ROOT, voPath, voWords, scriptSegments } from "./lib/vo.mjs";
import { OFFSETS } from "./lib/timeline.mjs";

const CACHE = path.join(VIDEO_ROOT, ".cache");
const CLIPS = path.join(CACHE, "clips");
const OUT = path.join(VIDEO_ROOT, "out");
fs.mkdirSync(OUT, { recursive: true });
const XF = 0.5; // crossfade seconds
const dur = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());

// ---- timeline ----------------------------------------------------------------------------------
// vos: voiceover lines + their start offset inside the clip. trimTo: cut dead air at the clip's end.
// hold: freeze-frame seconds appended. transition: xfade style used to ENTER this scene.
const VO_END_PAD = 0.9;
const voLen = (id) => dur(voPath(id));
const O = OFFSETS;
const SCENES = [
  { clip: "intro", vos: [{ id: "hook", at: O.intro }] },
  { clip: "chapter1", vos: [{ id: "ch1", at: O.chapter }], transition: "slideleft" },
  { clip: "shield", vos: [{ id: "shield", at: O.shield }], trimTo: O.shield + voLen("shield") + VO_END_PAD, transition: "slideleft" },
  { clip: "simulate", vos: [{ id: "simulate", at: O.simulate }], trimTo: O.simulate + voLen("simulate") + 0.8, transition: "fade" },
  { clip: "chapter2", vos: [{ id: "ch2", at: O.chapter }], transition: "slideleft" },
  { clip: "watchdog", vos: [{ id: "watchdog", at: O.watchdog }], trimTo: O.watchdog + voLen("watchdog") + VO_END_PAD, transition: "slideleft" },
  { clip: "blink", vos: [{ id: "blink", at: O.blink }], transition: "fade" },
  { clip: "chapter3", vos: [{ id: "ch3", at: O.chapter }], transition: "slideleft" },
  { clip: "pmamm", vos: [{ id: "pmamm", at: O.pmamm }], trimTo: O.pmamm + voLen("pmamm") + VO_END_PAD, transition: "slideleft" },
  { clip: "outro", vos: [{ id: "outro", at: O.outro }], transition: "fade" },
];
const xfOf = (s) => (s.transition === "slideleft" ? 0.55 : XF);
let cursor = 0;
for (const [i, s] of SCENES.entries()) {
  s.file = path.join(CLIPS, `${s.clip}.mp4`);
  s.hold ??= 0;
  const raw = dur(s.file);
  s.used = s.trimTo ? Math.min(raw, s.trimTo) : raw;
  s.len = s.used + s.hold;
  s.start = i === 0 ? 0 : cursor - xfOf(s);
  cursor = s.start + s.len;
  for (const v of s.vos) {
    const end = v.at + voLen(v.id);
    if (end > s.len + 0.05) console.warn(`  ⚠ ${s.clip}: voiceover "${v.id}" overruns the clip by ${(end - s.len).toFixed(2)}s`);
  }
}
const TOTAL = cursor;
console.log("timeline:", SCENES.map((s) => `${s.clip}@${s.start.toFixed(1)}+${s.len.toFixed(1)}`).join("  "), `→ ${TOTAL.toFixed(2)}s`);

// Report remaining silences > 1.6s so dead air never sneaks back in.
{
  const spans = SCENES.flatMap((s) => s.vos.map((v) => [s.start + v.at, s.start + v.at + voLen(v.id)])).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) {
    const gap = spans[i][0] - spans[i - 1][1];
    if (gap > 1.6) console.warn(`  ⚠ ${gap.toFixed(1)}s of silence at ${spans[i - 1][1].toFixed(1)}s`);
  }
}

// ---- captions -----------------------------------------------------------------------------------
function chunkText(text, max = 46) {
  const clauses = text.replace(/\s+—\s+/g, " — ").split(/(?<=[,.:;!?])\s+|\s+(?=—)/);
  const out = [];
  for (const clause of clauses) {
    const words = clause.trim().split(/\s+/).filter(Boolean);
    let line = [];
    for (const w of words) {
      if (line.length && [...line, w].join(" ").length > max) {
        out.push(line.join(" "));
        line = [];
      }
      line.push(w);
    }
    if (line.length) {
      // Merge very short tails into the previous line when it fits.
      const prev = out[out.length - 1];
      if (prev && line.join(" ").length < 14 && `${prev} ${line.join(" ")}`.length <= max + 8) out[out.length - 1] = `${prev} ${line.join(" ")}`;
      else out.push(line.join(" "));
    }
  }
  return out.map((l) => l.replace(/^—\s*/, ""));
}

const segments = Object.fromEntries(scriptSegments().map((s) => [s.id, s.text]));
const captions = []; // { start, end, html, kind }
for (const s of SCENES) for (const v of s.vos) {
  const words = voWords(v.id);
  const lines = chunkText(segments[v.id]);
  const totalTokens = lines.reduce((n, l) => n + l.split(/\s+/).length, 0);
  let tokenIdx = 0;
  const base = s.start + v.at;
  lines.forEach((line, i) => {
    const n = line.split(/\s+/).length;
    const a = Math.round((tokenIdx / totalTokens) * (words.length - 1));
    const b = Math.round(((tokenIdx + n - 1) / Math.max(1, totalTokens - 1)) * (words.length - 1));
    tokenIdx += n;
    captions.push({ start: base + words[a].start, end: base + words[Math.min(b, words.length - 1)].end, html: line, kind: "cap", seg: v.id, last: i === lines.length - 1 });
  });
}
captions.sort((x, y) => x.start - y.start);
// Close gaps between consecutive lines of the same segment so captions don't flicker.
for (let i = 0; i < captions.length - 1; i++) {
  const c = captions[i], n = captions[i + 1];
  if (c.kind === "cap" && n.kind === "cap" && c.seg === n.seg) c.end = n.start;
  else c.end = Math.min(c.end + 0.35, n.start);
}
const lastCap = captions[captions.length - 1];
lastCap.end = Math.min(lastCap.end + 0.6, TOTAL);

const capDir = path.join(CACHE, "captions");
fs.rmSync(capDir, { recursive: true, force: true });
fs.mkdirSync(capDir, { recursive: true });
{
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--allow-file-access-from-files"] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`file://${path.join(VIDEO_ROOT, "scenes", "caption.html")}`);
  await page.evaluate(() => window.__ready);
  await page.evaluate(() => window.show("", "cap"));
  await page.screenshot({ path: path.join(capDir, "blank.png"), omitBackground: true });
  for (const [i, c] of captions.entries()) {
    c.file = path.join(capDir, `c${String(i).padStart(3, "0")}.png`);
    await page.evaluate(({ html, kind }) => window.show(html, kind), c);
    await page.screenshot({ path: c.file, omitBackground: true });
  }
  await browser.close();
}
const capList = ["ffconcat version 1.0"];
let t = 0;
const blank = path.join(capDir, "blank.png");
for (const c of captions) {
  if (c.start > t + 0.001) capList.push(`file '${blank}'`, `duration ${(c.start - t).toFixed(3)}`);
  capList.push(`file '${c.file}'`, `duration ${(c.end - c.start).toFixed(3)}`);
  t = c.end;
}
capList.push(`file '${blank}'`, `duration ${Math.max(0.1, TOTAL - t).toFixed(3)}`, `file '${blank}'`);
fs.writeFileSync(path.join(capDir, "captions.ffconcat"), capList.join("\n"));
fs.writeFileSync(path.join(OUT, "captions.srt"), captions.filter((c) => c.kind === "cap").map((c, i) => {
  const ts = (x) => new Date(x * 1000).toISOString().slice(11, 23).replace(".", ",");
  return `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.html}\n`;
}).join("\n"));
console.log(`captions: ${captions.length} cues (also written to out/captions.srt)`);

// ---- audio --------------------------------------------------------------------------------------
// Ambient pad (Am–F–C–G, 8s per chord, breathing swells) + a soft "pulse" heartbeat, all synthesized.
const chord = (vals) => `if(eq(c,0),${vals[0]},if(eq(c,1),${vals[1]},if(eq(c,2),${vals[2]},${vals[3]})))`;
const V = [
  [110.0, 87.31, 130.81, 98.0],
  [164.81, 130.81, 196.0, 146.83],
  [220.0, 174.61, 261.63, 196.0],
  [261.63, 220.0, 329.63, 246.94],
];
const voice = (i, amp) => `${amp}*(sin(2*PI*(${chord(V[i])})*t)+0.6*sin(2*PI*(${chord(V[i])})*1.004*t))`;
const padExpr = `c=floor(mod(t,32)/8);` ; // placeholder (aevalsrc has no variables) — inlined below
void padExpr;
const inline = (e) => e.replaceAll("c,", "floor(mod(t\\,32)/8),").replaceAll("eq(floor", "eq(floor");
const env = "pow(sin(PI*mod(t\\,8)/8)\\,0.7)";
const pad = `(${[voice(0, 0.10), voice(1, 0.07), voice(2, 0.055), voice(3, 0.04)].join("+")})*${env}`;
const beat = "0.22*exp(-mod(t\\,1.25)*14)*sin(2*PI*52*t)+0.10*exp(-mod(t-0.32\\,1.25)*16)*sin(2*PI*49*t)*gte(mod(t\\,1.25)\\,0.32)";
const musicExpr = inline(`${pad}+${beat}`).replaceAll(",", "\\,").replaceAll("\\\\,", "\\,");
const musicFile = path.join(CACHE, "music.wav");
execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `aevalsrc=${musicExpr}:s=48000:d=${TOTAL.toFixed(2)}`,
  "-af", `lowpass=f=2200,aecho=0.8:0.6:90|180:0.3|0.18,afade=t=in:d=2.5,afade=t=out:st=${(TOTAL - 3.5).toFixed(2)}:d=3.5,volume=0.55`, "-ac", "2", musicFile]);

const voInputs = SCENES.flatMap((s) => s.vos.map((v) => ({ id: v.id, at: s.start + v.at })));
const voArgs = voInputs.flatMap((v) => ["-i", voPath(v.id)]);
const voFilter =
  voInputs.map((v, i) => `[${i}:a]aresample=48000,adelay=${Math.round(v.at * 1000)}|${Math.round(v.at * 1000)}[v${i}]`).join(";") +
  `;${voInputs.map((_, i) => `[v${i}]`).join("")}amix=inputs=${voInputs.length}:normalize=0,apad=whole_dur=${TOTAL.toFixed(2)}[vo]`;
const voFile = path.join(CACHE, "voiceover.wav");
execFileSync("ffmpeg", ["-y", "-v", "error", ...voArgs, "-filter_complex", voFilter, "-map", "[vo]", "-ac", "2", "-t", TOTAL.toFixed(2), voFile]);

// Duck the music under the voice, then master to -14 LUFS (streaming / social standard).
const mixFile = path.join(CACHE, "mix.wav");
execFileSync("ffmpeg", ["-y", "-v", "error", "-i", voFile, "-i", musicFile, "-filter_complex",
  "[1:a]volume=0.5[m];[m][0:a]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[duck];[0:a][duck]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[a]",
  "-map", "[a]", "-ar", "48000", mixFile]);
const voOnly = path.join(CACHE, "vo-mastered.wav");
execFileSync("ffmpeg", ["-y", "-v", "error", "-i", voFile, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-ar", "48000", voOnly]);

// ---- video --------------------------------------------------------------------------------------
const vIn = SCENES.flatMap((s) => ["-i", s.file]);
const parts = SCENES.map((s, i) => `[${i}:v]trim=duration=${s.used.toFixed(3)},setpts=PTS-STARTPTS,fps=30,format=yuv420p,settb=AVTB${s.hold ? `,tpad=stop_mode=clone:stop_duration=${s.hold}` : ""},setpts=PTS-STARTPTS[s${i}]`);
let prev = "s0";
let acc = SCENES[0].len;
SCENES.slice(1).forEach((s, k) => {
  const i = k + 1;
  const xf = xfOf(s);
  const offset = acc - xf;
  parts.push(`[${prev}][s${i}]xfade=transition=${s.transition ?? "fade"}:duration=${xf}:offset=${offset.toFixed(3)}[x${i}]`);
  prev = `x${i}`;
  acc = offset + s.len;
});
const capIdx = SCENES.length;
parts.push(`[${capIdx}:v]format=rgba,fps=30[cap]`, `[${prev}][cap]overlay=0:0:format=auto:shortest=1,format=yuv420p[v]`);

function render(outFile, audioFile) {
  execFileSync("ffmpeg", ["-y", "-v", "error", ...vIn, "-f", "concat", "-safe", "0", "-i", path.join(capDir, "captions.ffconcat"), "-i", audioFile,
    "-filter_complex", parts.join(";"), "-map", "[v]", "-map", `${capIdx + 1}:a`,
    "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-profile:v", "high", "-c:a", "aac", "-b:a", "192k", "-t", TOTAL.toFixed(2),
    "-movflags", "+faststart", outFile], { stdio: "inherit" });
  console.log(`✓ ${path.relative(VIDEO_ROOT, outFile)} (${dur(outFile).toFixed(2)}s)`);
}
render(path.join(OUT, "PerpPulse-demo.mp4"), mixFile);
render(path.join(OUT, "PerpPulse-demo-no-music.mp4"), voOnly);
