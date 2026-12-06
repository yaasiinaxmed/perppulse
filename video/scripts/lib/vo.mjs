// Voiceover helpers: segment durations + word-level timestamps (from Whisper).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const VIDEO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const VO_DIR = path.join(VIDEO_ROOT, ".cache", "vo");

export function voPath(id) {
  return path.join(VO_DIR, `${id}.mp3`);
}

export function voDuration(id) {
  return Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", voPath(id)]).toString().trim());
}

export function voWords(id) {
  return JSON.parse(fs.readFileSync(path.join(VO_DIR, `${id}.words.json`), "utf8")).words;
}

/** Start time (s) of the nth word matching `re` in a segment. Falls back to `fallback`. */
export function wordAt(id, re, nth = 0, fallback = 0) {
  const hits = voWords(id).filter((w) => re.test(w.word));
  return hits[nth]?.start ?? fallback;
}

export function scriptSegments() {
  return JSON.parse(fs.readFileSync(path.join(VIDEO_ROOT, "script.json"), "utf8"));
}
