// Live data for the motion scenes, read from the deployed app at render time (never invented).
// APP_URL defaults to production. RESOLVE="host:443:ip" pins DNS (for networks that can't reach every edge IP).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { VIDEO_ROOT } from "./vo.mjs";

export const APP = (process.env.APP_URL || "https://perppulse.yasinahmed.xyz").replace(/\/$/, "");
export const HOST = new URL(APP).host;
/** Chrome flag that applies the same DNS pin to the recording browser. */
export const CHROME_ARGS = process.env.RESOLVE
  ? [`--host-resolver-rules=MAP ${process.env.RESOLVE.split(":")[0]} ${process.env.RESOLVE.split(":").slice(-1)[0]}`]
  : [];

/** curl wrapper → { status, headers, json }. */
export function request(urlPath, { method = "GET", body } = {}) {
  const args = ["-s", "-D", "-", "-X", method, `${APP}${urlPath}`];
  if (process.env.RESOLVE) args.unshift("--resolve", process.env.RESOLVE);
  if (body) args.push("-H", "content-type: application/json", "--data", JSON.stringify(body));
  const raw = execFileSync("curl", args, { maxBuffer: 32 * 1024 * 1024 }).toString();
  const split = raw.search(/\r?\n\r?\n/);
  const head = raw.slice(0, split).split(/\r?\n/);
  const status = Number(head[0].split(" ")[1]);
  const headers = Object.fromEntries(head.slice(1).map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
  const text = raw.slice(split).trim();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status, headers, json };
}

/** The app's public sample wallets (src/lib/jupiter-sample.ts). */
export function sampleOwners() {
  const src = fs.readFileSync(path.join(VIDEO_ROOT, "..", "src", "lib", "jupiter-sample.ts"), "utf8");
  return [...src.matchAll(/"([1-9A-HJ-NP-Za-km-z]{32,44})"/g)].map((m) => m[1]);
}
