import { Activity } from "lucide-react";

/** PerpPulse mark: pulse line on the violet gradient tile, with the wordmark in the heading face (Inter Tight). */
export function Logo({ size = 30, textClassName = "text-lg" }: { size?: number; textClassName?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        className="brand-gradient grid shrink-0 place-items-center rounded-[9px] ring-1 ring-white/15"
        style={{ width: size, height: size }}
      >
        <Activity className="text-white" style={{ width: size * 0.55, height: size * 0.55 }} strokeWidth={2.6} />
      </span>
      <span className={`font-heading font-bold leading-none tracking-tight text-white ${textClassName}`}>PerpPulse</span>
    </span>
  );
}
