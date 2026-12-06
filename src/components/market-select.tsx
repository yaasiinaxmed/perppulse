"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fmtPct, fmtPrice } from "@/lib/format";
import { SYMBOLS, type MarketSymbol } from "@/lib/types";
import { useTerminal } from "./terminal-context";

export function MarketSelect({ onSelect }: { onSelect?: () => void }) {
  const { data, symbol, selectMarket } = useTerminal();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    listRef.current?.focus();
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, symbol]);

  const choose = (s: MarketSymbol) => {
    selectMarket(s);
    setOpen(false);
    onSelect?.();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % SYMBOLS.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + SYMBOLS.length) % SYMBOLS.length);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(SYMBOLS[active]);
    }
  };

  const current = data?.markets.find((m) => m.symbol === symbol);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!open) setActive(SYMBOLS.indexOf(symbol));
          setOpen((o) => !o);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-xs transition-colors ${
          open ? "border-brand" : "border-edge hover:border-edge-strong"
        }`}
      >
        <span className="font-semibold text-ink">{symbol}-PERP</span>
        {current && <span className="num text-muted">{fmtPrice(current.markPrice)}</span>}
        <ChevronDown className={`size-3.5 text-faint transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <ul
          ref={listRef}
          role="listbox"
          tabIndex={-1}
          aria-label="Select market"
          onKeyDown={onKey}
          className="absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-xl border border-edge bg-card p-1 shadow-2xl shadow-black/60 outline-none"
        >
          <li className="label px-2.5 pb-1.5 pt-2 text-[10px]" aria-hidden>
            Perp markets
          </li>
          {SYMBOLS.map((s, i) => {
            const m = data?.markets.find((x) => x.symbol === s);
            const selected = s === symbol;
            return (
              <li
                key={s}
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(s)}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 ${
                  i === active ? "bg-raised" : ""
                }`}
              >
                <span className="grid w-4 place-items-center">
                  {selected && <Check className="size-3.5 text-brand" strokeWidth={3} />}
                </span>
                <span className="flex-1">
                  <span className={`block text-[13px] font-semibold ${selected ? "text-ink" : "text-ink/90"}`}>{s}-PERP</span>
                  <span className="block text-[10px] text-faint">{m?.name ?? ""}</span>
                </span>
                <span className="text-right">
                  <span className="num block text-xs text-ink">{m ? fmtPrice(m.markPrice) : "—"}</span>
                  {m && (
                    <span className={`num block text-[10px] ${m.change24h >= 0 ? "text-pos" : "text-neg"}`}>
                      {fmtPct(m.change24h, 2, true)}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
