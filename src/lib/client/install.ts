"use client";

import { useSyncExternalStore } from "react";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let offer: InstallPrompt | null = null;
let installed = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

// The browser offers this once, early, so it is caught as soon as the code loads rather than when a menu opens.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); offer = event as InstallPrompt; changed(); });
  window.addEventListener("appinstalled", () => { offer = null; installed = true; changed(); });
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const standalone = () => installed || window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

/** `installed` when already running as an app. `install` returns false when the browser has no prompt to show. */
export function useInstall() {
  const isInstalled = useSyncExternalStore(subscribe, standalone, () => false);
  async function install() {
    if (!offer) return false;
    const current = offer;
    offer = null;
    await current.prompt();
    await current.userChoice;
    return true;
  }
  return { installed: isInstalled, install };
}
