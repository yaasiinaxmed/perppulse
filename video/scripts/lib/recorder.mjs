// CDP screencast recorder with pause/resume (jump cuts over loading waits) and
// a virtual clock so scene actions can be synced to voiceover timestamps.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export class Recorder {
  constructor(page, outDir) {
    this.page = page;
    this.outDir = outDir;
    this.frames = []; // { file, vt }  vt = virtual time (s)
    this.paused = false;
    this.pausedTotal = 0;
    this.pauseStartedAt = 0;
    this.startedAt = 0;
    this.n = 0;
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
  }

  now() {
    return performance.now() / 1000;
  }

  /** Virtual (recorded) time in seconds. */
  get vt() {
    const paused = this.paused ? this.now() - this.pauseStartedAt : 0;
    return this.now() - this.startedAt - this.pausedTotal - paused;
  }

  async #snapshot() {
    const buf = await this.page.screenshot({ type: "jpeg", quality: 92 });
    this.#push(buf);
  }

  #push(buf) {
    const file = path.join(this.outDir, `f${String(++this.n).padStart(6, "0")}.jpg`);
    fs.writeFileSync(file, buf);
    this.frames.push({ file, vt: Math.max(0, this.vt) });
  }

  async start() {
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on("Page.screencastFrame", async ({ data, sessionId }) => {
      if (!this.paused && this.startedAt) this.#push(Buffer.from(data, "base64"));
      try {
        await this.cdp.send("Page.screencastFrameAck", { sessionId });
      } catch {
        /* session closed */
      }
    });
    this.startedAt = this.now();
    await this.#snapshot();
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.pauseStartedAt = this.now();
  }

  async resume() {
    if (!this.paused) return;
    this.pausedTotal += this.now() - this.pauseStartedAt;
    this.paused = false;
    await this.#snapshot(); // the screen changed while paused
  }

  /** Run `fn` with recording paused (cuts out waiting), e.g. network/AI loading. */
  async cut(fn) {
    this.pause();
    try {
      return await fn();
    } finally {
      await this.resume();
    }
  }

  /** Wait until the recorded clock reaches `t` seconds (no-op if already past). */
  async at(t) {
    const wait = t - this.vt;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait * 1000));
  }

  async hold(seconds) {
    await new Promise((r) => setTimeout(r, seconds * 1000));
  }

  async stop() {
    await this.#snapshot();
    await this.cdp.send("Page.stopScreencast").catch(() => {});
    return this.vt;
  }

  /** Encode frames to a CFR 30fps H.264 clip of exactly `minDuration` seconds or longer. */
  encode(outFile, minDuration = 0) {
    const frames = this.frames.sort((a, b) => a.vt - b.vt);
    const end = Math.max(frames[frames.length - 1].vt + 1 / 30, minDuration);
    const lines = ["ffconcat version 1.0"];
    frames.forEach((f, i) => {
      const next = i + 1 < frames.length ? frames[i + 1].vt : end;
      const d = Math.max(0.001, next - f.vt);
      lines.push(`file '${f.file}'`, `duration ${d.toFixed(4)}`);
    });
    lines.push(`file '${frames[frames.length - 1].file}'`);
    const list = path.join(this.outDir, "frames.ffconcat");
    fs.writeFileSync(list, lines.join("\n"));
    execFileSync("ffmpeg", [
      "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list,
      "-vf", "fps=30,scale=1920:1080:flags=lanczos,format=yuv420p",
      "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-movflags", "+faststart", outFile,
    ]);
    return end;
  }
}

/** Smooth cursor travel + click on a locator. */
export async function clickOn(page, locator, { steps = 28, pauseBefore = 120 } = {}) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  const box = await locator.boundingBox();
  if (!box) throw new Error("clickOn: element not visible");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
  await new Promise((r) => setTimeout(r, pauseBefore));
  await page.mouse.down();
  await new Promise((r) => setTimeout(r, 70));
  await page.mouse.up();
}

export async function hoverOn(page, locator, steps = 26) {
  const box = await locator.boundingBox();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}

/** Smooth scroll of the window or a scrollable element. */
export async function smoothScroll(page, { selector = null, top, duration = 900 }) {
  await page.evaluate(
    ({ selector, top, duration }) =>
      new Promise((resolve) => {
        const el = selector ? document.querySelector(selector) : document.scrollingElement;
        if (!el) return resolve();
        const start = el.scrollTop;
        const t0 = performance.now();
        const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
        const step = (now) => {
          const p = Math.min(1, (now - t0) / duration);
          el.scrollTop = start + (top - start) * ease(p);
          if (p < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      }),
    { selector, top, duration },
  );
}

export async function typeSlow(page, text, delay = 85) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await new Promise((r) => setTimeout(r, delay));
  }
}
