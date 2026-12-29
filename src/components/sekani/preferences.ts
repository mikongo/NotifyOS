import { useCallback, useSyncExternalStore } from "react";

/** Switches kept in this browser only: whether Sekani is paused here, makes sound, and listens for its name. */
export const PAUSED = "notify.sekani.paused";
export const SOUND = "notify.sekani.sound";
export const WAKE = "notify.sekani.wake";
const CHANGED = "sekani:preferences";

export function readSwitch(key: string, fallback: boolean) {
  try {
    const saved = window.localStorage.getItem(key);
    return saved === null ? fallback : saved === "on";
  } catch { return fallback; }
}

export function writeSwitch(key: string, on: boolean) {
  try { window.localStorage.setItem(key, on ? "on" : "off"); } catch { /* storage can be blocked */ }
  window.dispatchEvent(new Event(CHANGED));
}

export function useSwitch(key: string, fallback: boolean) {
  const value = useSyncExternalStore(
    (notify) => {
      window.addEventListener(CHANGED, notify);
      window.addEventListener("storage", notify);
      return () => { window.removeEventListener(CHANGED, notify); window.removeEventListener("storage", notify); };
    },
    () => readSwitch(key, fallback),
    () => fallback,
  );
  const set = useCallback((on: boolean) => writeSwitch(key, on), [key]);
  return [value, set] as const;
}
