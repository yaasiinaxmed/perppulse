"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Hydration-safe browser values without setState-in-effect: the server snapshot is a fixed fallback,
 * the client reads the real value, and React re-renders when it changes.
 */

const noopSubscribe = () => () => undefined;

/** window.location.origin on the client, "" during SSR. */
export function useOrigin(): string {
  return useSyncExternalStore(
    noopSubscribe,
    () => window.location.origin,
    () => "",
  );
}

// ---- ticking clock (one shared timer per interval) ----
const clocks = new Map<number, { now: number; subs: Set<() => void>; id: ReturnType<typeof setInterval> | null }>();
function clock(ms: number) {
  let c = clocks.get(ms);
  if (!c) {
    c = { now: Date.now(), subs: new Set(), id: null };
    clocks.set(ms, c);
  }
  return c;
}

/** Date.now(), refreshed every `ms` (0 during SSR). */
export function useNow(ms = 5_000): number {
  const subscribe = useCallback(
    (cb: () => void) => {
      const c = clock(ms);
      c.subs.add(cb);
      if (!c.id) {
        c.id = setInterval(() => {
          c.now = Date.now();
          c.subs.forEach((f) => f());
        }, ms);
      }
      return () => {
        c.subs.delete(cb);
        if (c.subs.size === 0 && c.id) {
          clearInterval(c.id);
          c.id = null;
        }
      };
    },
    [ms],
  );
  return useSyncExternalStore(
    subscribe,
    () => clock(ms).now,
    () => 0,
  );
}

// ---- localStorage ----
const LOCAL_EVENT = "perppulse:local-storage";

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Writes (or removes, for null) a JSON value and notifies every useLocalStorage reader in this tab. */
export function writeLocal(key: string, value: unknown) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: value lasts for this render only */
  }
  window.dispatchEvent(new CustomEvent(LOCAL_EVENT, { detail: key }));
}

/**
 * A JSON value in localStorage, shared across components and tabs. `parse` validates the stored
 * value (it may be missing, stale or edited by hand) and returns the fallback when it is unusable.
 */
export function useLocalStorage<T>(key: string, parse: (raw: unknown) => T): [T, (v: T | null) => void] {
  const subscribe = useCallback(
    (cb: () => void) => {
      const onLocal = (e: Event) => (e as CustomEvent<string>).detail === key && cb();
      const onStorage = (e: StorageEvent) => e.key === key && cb();
      window.addEventListener(LOCAL_EVENT, onLocal);
      window.addEventListener("storage", onStorage);
      return () => {
        window.removeEventListener(LOCAL_EVENT, onLocal);
        window.removeEventListener("storage", onStorage);
      };
    },
    [key],
  );
  // Raw strings are compared by value, so the snapshot is stable between renders.
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(key),
    () => null,
  );
  const value = useMemo(() => {
    try {
      return parse(raw == null ? null : JSON.parse(raw));
    } catch {
      return parse(null);
    }
  }, [raw, parse]);
  const set = useCallback((v: T | null) => writeLocal(key, v), [key]);
  return [value, set];
}
