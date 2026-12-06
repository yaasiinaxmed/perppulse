"use client";

import { BellRing, Check, Copy, ExternalLink, Radio, Send, Siren, Smartphone } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocalStorage } from "@/lib/client-hooks";
import { fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import { blinkUrl, rescueActionUrl, type ShieldPosition } from "@/lib/shield-types";

const STORAGE_KEY = "perppulse.watchdog.v1";
const THRESHOLDS = [0.08, 0.1, 0.12] as const;
/** One alert per position per this window while armed. */
const COOLDOWN_MS = 10 * 60_000;

interface Settings {
  threshold: number;
  telegram: string;
  webhook: string;
}
const DEFAULTS: Settings = { threshold: 0.1, telegram: "", webhook: "" };

/** Validates whatever is in storage (missing, old or hand-edited) into usable settings. */
function parseSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Settings>;
  return {
    threshold: THRESHOLDS.includes(s.threshold as (typeof THRESHOLDS)[number]) ? s.threshold! : DEFAULTS.threshold,
    telegram: typeof s.telegram === "string" ? s.telegram : "",
    webhook: typeof s.webhook === "string" ? s.webhook : "",
  };
}

const validWebhook = (u: string) => {
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
};

interface Alert {
  position: ShieldPosition;
  triggered: boolean;
  blink: string;
  webLink: string;
  title: string;
  body: string;
  at: number;
}

function evaluate(p: ShieldPosition, owner: string, threshold: number, buffer: number, origin: string, at: number): Alert {
  const action = rescueActionUrl(origin, owner, p.pubkey, buffer);
  const blink = blinkUrl(action);
  const webLink = `${origin}/?${new URLSearchParams({ owner, position: p.pubkey }).toString()}`;
  const triggered = p.distancePct != null && p.distancePct < threshold;
  const name = `${p.asset}-PERP ${p.side.toUpperCase()} ${p.leverage.toFixed(1)}x`;
  const where = `Liquidation ${fmtPrice(p.liquidationPrice)} is ${p.distancePct != null ? fmtPct(p.distancePct, 2) : "n/a"} from mark ${fmtPrice(p.mark)}`;
  const rescue =
    p.suggestedTopUp > 0
      ? `Rescue to ${fmtPct(buffer, 0)}: Top Up ${fmtUsd(p.suggestedTopUp)} USDC` +
        (p.suggestedCutUsd ? `, or Deleverage −${fmtUsd(p.suggestedCutUsd, { compact: true })} size ($0 USDC).` : ".")
      : `Already ≥ ${fmtPct(buffer, 0)} buffer.`;
  return {
    position: p,
    triggered,
    blink,
    webLink,
    title: triggered ? `🚨 PerpPulse Watchdog · ${name}` : `✅ PerpPulse Watchdog · ${name}`,
    body: triggered
      ? `${where} (alert < ${fmtPct(threshold, 0)}). ${rescue}`
      : `${where}, above your ${fmtPct(threshold, 0)} alert. No action needed. ${rescue}`,
    at,
  };
}

export function WatchdogCard({
  positions,
  owner,
  selected,
  buffer,
  origin,
  checkedAt,
}: {
  positions: ShieldPosition[] | null;
  owner: string | null;
  selected: string | null;
  buffer: number;
  origin: string;
  /** When `positions` were last read from chain (each refresh re-runs the armed check). */
  checkedAt: number | null;
}) {
  const [settings, saveSettings] = useLocalStorage(STORAGE_KEY, parseSettings);
  const [testAlert, setTestAlert] = useState<Alert | null>(null);
  const [copied, setCopied] = useState<"blink" | "msg" | null>(null);
  const [webhookState, setWebhookState] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [armNote, setArmNote] = useState<string | null>(null);
  const lastFired = useRef(new Map<string, number>());
  const update = (patch: Partial<Settings>) => saveSettings({ ...settings, ...patch });

  // Selected position, else the one closest to liquidation.
  const target = useMemo(() => {
    if (!positions?.length) return null;
    return positions.find((p) => p.pubkey === selected) ?? [...positions].sort((a, b) => (a.distancePct ?? 1) - (b.distancePct ?? 1))[0];
  }, [positions, selected]);

  // While armed, the latest on-chain read is checked against the rule; the first tripped position is shown.
  const armedAlert = useMemo(() => {
    if (!armed || !positions || !owner || !origin || checkedAt == null) return null;
    for (const p of positions) {
      const a = evaluate(p, owner, settings.threshold, buffer, origin, checkedAt);
      if (a.triggered) return a;
    }
    return null;
  }, [armed, positions, owner, origin, checkedAt, settings.threshold, buffer]);
  const alert = armedAlert && (!testAlert || armedAlert.at >= testAlert.at) ? armedAlert : testAlert;

  const message = alert ? `${alert.title}\n${alert.body}\nSign the rescue: ${alert.blink}` : "";
  const hookOk = settings.webhook === "" || validWebhook(settings.webhook);

  const postWebhook = useCallback(
    async (a: Alert) => {
      if (!validWebhook(settings.webhook)) return "Add an https:// webhook URL first.";
      try {
        // no-cors: the browser sends the POST but cannot read the reply, so delivery is not confirmed here.
        await fetch(settings.webhook, {
          method: "POST",
          mode: "no-cors",
          headers: { "content-type": "text/plain" },
          body: JSON.stringify({
            source: "perppulse-watchdog",
            triggered: a.triggered,
            threshold: settings.threshold,
            telegram: settings.telegram || null,
            position: {
              pubkey: a.position.pubkey,
              market: `${a.position.asset}-PERP`,
              side: a.position.side,
              distancePct: a.position.distancePct,
              liquidationPrice: a.position.liquidationPrice,
              mark: a.position.mark,
            },
            rescue: { topUpUsdc: a.position.suggestedTopUp, deleverageCutUsd: a.position.suggestedCutUsd, buffer },
            blink: a.blink,
            text: `${a.title}\n${a.body}`,
            at: new Date(a.at).toISOString(),
          }),
        });
        return `Dispatched ${new Date().toLocaleTimeString()} from this browser. Delivery can't be confirmed here (no-cors); check your endpoint.`;
      } catch (e) {
        return `Could not reach the webhook: ${e instanceof Error ? e.message : "network error"}`;
      }
    },
    [settings, buffer],
  );

  const onTest = () => {
    if (!target || !owner || !origin) return;
    setWebhookState(null);
    setTestAlert(evaluate(target, owner, settings.threshold, buffer, origin, Date.now()));
  };

  // Armed: each positions refresh (30 s) re-checks the rule; a trip fires a browser notification (+ webhook), once per 10 min per position.
  useEffect(() => {
    if (!armedAlert) return;
    const key = armedAlert.position.pubkey;
    if (armedAlert.at - (lastFired.current.get(key) ?? 0) < COOLDOWN_MS) return;
    lastFired.current.set(key, armedAlert.at);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const n = new Notification(armedAlert.title, { body: armedAlert.body, tag: key });
      n.onclick = () => window.open(armedAlert.blink, "_blank", "noopener");
    }
    if (validWebhook(settings.webhook)) void postWebhook(armedAlert).then(setWebhookState);
  }, [armedAlert, settings.webhook, postWebhook]);

  const toggleArm = async () => {
    if (armed) return setArmed(false);
    if (typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission().catch(() => undefined);
    const perm = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
    setArmNote(perm === "granted" ? null : "Browser notifications are blocked, so alerts appear on this card only.");
    lastFired.current.clear();
    setArmed(true);
  };

  async function copy(kind: "blink" | "msg") {
    if (!alert) return;
    try {
      await navigator.clipboard.writeText(kind === "blink" ? alert.blink : message);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  const tgHandle = settings.telegram.replace(/^@/, "").trim();
  const tgShare = alert ? `https://t.me/share/url?url=${encodeURIComponent(alert.blink)}&text=${encodeURIComponent(`${alert.title}\n${alert.body}`)}` : "";

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-white">
          <Siren className="size-4 text-rose-400" /> Liquidation Watchdog &amp; Alert Rule
        </h2>
        <span
          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            armed ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-white/[0.08] bg-white/[0.02] text-zinc-400"
          }`}
        >
          <span className={`size-1.5 rounded-full ${armed ? "bg-emerald-400 pulse-dot" : "bg-zinc-500"}`} />
          {armed ? `Armed · this tab${checkedAt ? ` · ${new Date(checkedAt).toLocaleTimeString()}` : ""}` : "Not armed"}
        </span>
      </div>
      <p className="mt-1 text-xs text-zinc-400">
        Alert when the distance to liquidation drops below your threshold. Each alert carries an Emergency Rescue Blink with the live rescue math.
      </p>

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <div>
          <span className="label text-[10px]">Alert when distance to liq &lt;</span>
          <div className="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-white/[0.08] bg-[#0b0d12] p-1 text-xs">
            {THRESHOLDS.map((t) => (
              <button
                key={t}
                onClick={() => update({ threshold: t })}
                className={`num rounded-md py-1.5 font-medium ${settings.threshold === t ? "bg-white text-black" : "text-zinc-400 hover:text-white"}`}
              >
                {(t * 100).toFixed(0)}%
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="label text-[10px]">Telegram handle (optional)</span>
          <input
            value={settings.telegram}
            onChange={(e) => update({ telegram: e.target.value.slice(0, 64) })}
            placeholder="@yourhandle"
            spellCheck={false}
            className="field mt-1 py-2 text-xs"
          />
        </label>
        <label className="block">
          <span className="label text-[10px]">Webhook URL (optional)</span>
          <input
            value={settings.webhook}
            onChange={(e) => update({ webhook: e.target.value.trim().slice(0, 500) })}
            placeholder="https://…"
            spellCheck={false}
            className={`field mt-1 py-2 text-xs ${hookOk ? "" : "border-rose-500/50"}`}
          />
        </label>
      </div>
      <p className="mt-2 text-[10px] text-zinc-500">Saved in this browser only (localStorage). Nothing is sent to PerpPulse.</p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button onClick={onTest} disabled={!target || !origin} className="btn-primary px-3 py-1.5 text-xs">
          <BellRing className="size-3.5" /> Test Watchdog Alert
        </button>
        <button onClick={toggleArm} disabled={!positions?.length} className="btn-ghost text-xs">
          <Radio className="size-3.5" /> {armed ? "Disarm" : "Arm while this tab is open"}
        </button>
        {!target && <span className="text-[11px] text-zinc-500">Load a position first.</span>}
      </div>
      {armNote && armed && <p className="mt-2 text-[11px] text-amber-300">{armNote}</p>}

      {alert && (
        <div className="mt-4 grid gap-4 lg:grid-cols-5">
          <div className="space-y-3 lg:col-span-3">
            <div
              className={`rounded-xl border p-3 ${alert.triggered ? "border-rose-500/30 bg-rose-500/5" : "border-emerald-500/30 bg-emerald-500/5"}`}
            >
              <div className={`text-xs font-semibold ${alert.triggered ? "text-rose-300" : "text-emerald-300"}`}>
                {alert.triggered ? "TRIGGERED" : "CLEAR"} ·{" "}
                <span className="num">
                  {alert.position.distancePct != null ? fmtPct(alert.position.distancePct, 2) : "n/a"} {alert.triggered ? "<" : "≥"}{" "}
                  {fmtPct(settings.threshold, 0)}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-zinc-400">
                Evaluated {alert.position.asset}-PERP {alert.position.side.toUpperCase()} at {new Date(alert.at).toLocaleTimeString()} from the live
                on-chain read.
              </p>
            </div>
            <div>
              <span className="label text-[10px]">Emergency Rescue Blink</span>
              <div className="num mt-1 break-all rounded-lg border border-white/[0.08] bg-[#0b0d12] p-2.5 text-[10px] text-zinc-400">{alert.blink}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button onClick={() => copy("blink")} className="btn-ghost text-xs">
                  {copied === "blink" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />} Copy Blink
                </button>
                <a href={alert.blink} target="_blank" rel="noreferrer" className="btn-ghost text-xs">
                  Open Blink <ExternalLink className="size-3.5" />
                </a>
                <a href={alert.webLink} className="btn-ghost text-xs">
                  Open in Shield
                </a>
              </div>
            </div>
            <div>
              <span className="label text-[10px]">Delivery</span>
              <div className="mt-1 flex flex-wrap gap-2">
                <a href={tgShare} target="_blank" rel="noreferrer" className="btn-ghost text-xs">
                  <Send className="size-3.5" /> Share to Telegram{tgHandle ? ` (@${tgHandle})` : ""}
                </a>
                <button onClick={() => copy("msg")} className="btn-ghost text-xs">
                  {copied === "msg" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />} Copy message
                </button>
                <button
                  onClick={async () => setWebhookState(await postWebhook(alert))}
                  disabled={!validWebhook(settings.webhook)}
                  className="btn-ghost text-xs"
                >
                  Send to webhook
                </button>
              </div>
              {webhookState && <p className="mt-2 text-[11px] text-zinc-400">{webhookState}</p>}
              <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
                Automatic Telegram delivery needs a bot token on a server, which is not configured, so PerpPulse never claims a Telegram message was
                sent. &quot;Share to Telegram&quot; opens Telegram with this message ready to send.
              </p>
            </div>
          </div>

          {/* Mobile notification preview */}
          <div className="lg:col-span-2">
            <span className="label flex items-center gap-1.5 text-[10px]">
              <Smartphone className="size-3" /> Mobile preview
            </span>
            <div className="mx-auto mt-1 w-full max-w-[280px] rounded-[28px] border border-white/[0.1] bg-gradient-to-b from-[#171b24] to-[#0b0d12] p-3 pt-6">
              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.06] p-3 backdrop-blur">
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="flex items-center gap-1.5 font-semibold uppercase tracking-wide">
                    <span className="grid size-4 place-items-center rounded bg-violet-500 text-[8px] font-bold text-white">P</span>
                    {settings.telegram ? "Telegram" : "PerpPulse"}
                  </span>
                  <span>now</span>
                </div>
                <p className="mt-1.5 text-[12px] font-semibold leading-snug text-white">{alert.title}</p>
                <p className="mt-1 text-[11px] leading-snug text-zinc-300">{alert.body}</p>
                <a
                  href={alert.blink}
                  target="_blank"
                  rel="noreferrer"
                  className={`mt-2.5 block rounded-lg py-1.5 text-center text-[11px] font-semibold ${alert.triggered ? "bg-rose-500 text-white" : "bg-white/10 text-white"}`}
                >
                  {alert.triggered ? "Sign Emergency Rescue" : "Open Shield Blink"}
                </a>
              </div>
              <div className="mx-auto mt-4 h-1 w-16 rounded-full bg-white/20" />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
