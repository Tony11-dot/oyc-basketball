"use client";

import { useSyncExternalStore } from "react";

// Browser-only values (saved preferences, "are we on the client yet") read
// through useSyncExternalStore: the server and the hydrating render both use the
// server snapshot, so there is no hydration mismatch and no setState-in-effect.

const listeners = new Set<() => void>();
// Used when localStorage throws (private mode), so a choice still applies for this visit.
const memory = new Map<string, string>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  window.addEventListener("storage", cb); // another tab changed it
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

function read(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Save a string and re-render every component reading it. */
export function writeStored(key: string, value: string): void {
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // best-effort persistence; the in-memory copy still applies
  }
  listeners.forEach((cb) => cb());
}

/** The saved string for `key`, or null on the server, during hydration, and when nothing is saved. */
export function useStored(key: string): string | null {
  return useSyncExternalStore(subscribe, () => read(key), () => null);
}

const noopSubscribe = () => () => {};

/** False on the server and while hydrating, true afterwards. */
export function useIsClient(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}
