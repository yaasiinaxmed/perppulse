export function priceDecimals(p: number): number {
  const a = Math.abs(p);
  if (a >= 1000) return 1;
  if (a >= 10) return 2;
  if (a >= 1) return 3;
  return 5;
}

export function fmtPrice(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return "—";
  const d = priceDecimals(p);
  return "$" + p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtUsd(v: number | null | undefined, opts: { signed?: boolean; compact?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : opts.signed && v > 0 ? "+" : "";
  const a = Math.abs(v);
  if (opts.compact && a >= 1e3) {
    const units: [number, string][] = [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
    for (const [n, s] of units) if (a >= n) return `${sign}$${(a / n).toFixed(a / n >= 100 ? 0 : 2)}${s}`;
  }
  return `${sign}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtPct(v: number | null | undefined, digits = 2, signed = false): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = (v * 100).toFixed(digits);
  return `${signed && v > 0 ? "+" : ""}${s}%`;
}

export function fmtNum(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtHours(h: number): string {
  if (!Number.isFinite(h)) return "—";
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)}h`;
  return `${(h / 24).toFixed(1)}d`;
}
