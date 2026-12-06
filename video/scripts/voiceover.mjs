// Generates the AI voiceover (OpenAI TTS) per segment + word timestamps (Whisper) for captions.
// Usage: node video/scripts/voiceover.mjs   (FORCE=1 to regenerate, VO_VOICE=onyx to change voice)
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(root, "..", ".env.local"), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const KEY = env.OPENAI_API_KEY;
const VOICE = process.env.VO_VOICE || "cedar";
const segments = JSON.parse(fs.readFileSync(path.join(root, "script.json"), "utf8"));
const outDir = path.join(root, ".cache", "vo");
fs.mkdirSync(outDir, { recursive: true });

const INSTRUCTIONS =
  "Voice: confident, modern tech-launch narrator. Tone: crisp, energetic but credible, like a polished product keynote. " +
  "Pace: medium-fast with natural pauses at dashes and commas. Pronounce 'USDC' as U-S-D-C, 'RPC' as R-P-C, 'pm-AMM' as 'P-M A-M-M', " +
  "'PREDICT' as 'predict', 'SOL' as 'sol', 'PerpPulse' as 'Perp Pulse'.";

for (const seg of segments) {
  const mp3 = path.join(outDir, `${seg.id}.mp3`);
  if (!fs.existsSync(mp3) || process.env.FORCE) {
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: VOICE, input: seg.text, instructions: INSTRUCTIONS, response_format: "mp3" }),
    });
    if (!res.ok) throw new Error(`TTS ${seg.id}: ${res.status} ${await res.text()}`);
    fs.writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
  }

  const wordsFile = path.join(outDir, `${seg.id}.words.json`);
  if (!fs.existsSync(wordsFile) || process.env.FORCE) {
    const form = new FormData();
    form.append("file", new Blob([fs.readFileSync(mp3)], { type: "audio/mpeg" }), `${seg.id}.mp3`);
    form.append("model", "whisper-1");
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "word");
    form.append("timestamp_granularities[]", "segment");
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: form });
    if (!res.ok) throw new Error(`Whisper ${seg.id}: ${res.status} ${await res.text()}`);
    fs.writeFileSync(wordsFile, JSON.stringify(await res.json(), null, 1));
  }

  const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp3]).toString().trim());
  console.log(`${seg.id.padEnd(9)} ${dur.toFixed(2)}s`);
}
