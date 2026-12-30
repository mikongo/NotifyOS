"use client";

import { api } from "./api";

export type Device = { id: string; label: string; createdAt: string; lastSentAt: string | null; fingerprint: string };
export type DeviceList = { ready: boolean; publicKey: string | null; devices: Device[] };
/** What this browser can do. `install-first` is an iPhone or iPad where the app is not on the Home Screen yet. */
export type PushSupport = "supported" | "install-first" | "unsupported" | "blocked";

const isApplePhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
  if (isApplePhone() && !isInstalled()) return "install-first";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  return Notification.permission === "denied" ? "blocked" : "supported";
}

async function currentSubscription() {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return await registration?.pushManager?.getSubscription() ?? null;
}

const toBytes = (base64url: string) => Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** The same fingerprint the server keeps, so a browser can find itself in the list. */
export async function thisDevice() {
  const subscription = await currentSubscription();
  if (!subscription) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subscription.endpoint));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Call it straight from a press: phones only ask for permission then. Returns false if the person said no. */
export async function turnOnPush(publicKey: string) {
  if (await Notification.requestPermission() !== "granted") return false;
  await navigator.serviceWorker.register("/push-sw.js", { scope: "/", updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  // A leftover one may have been made with an older key, which browsers refuse to replace.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) });
  const { endpoint, keys } = subscription.toJSON();
  try {
    await api("/api/v1/me/devices", { method: "POST", body: { endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth }, serverKey: publicKey } });
  } catch (error) {
    await subscription.unsubscribe().catch(() => false);
    throw error;
  }
  return true;
}

/** Makes this browser stop accepting. The server forgets it at sign-out, or on its next send. */
export async function dropSubscription() {
  await (await currentSubscription())?.unsubscribe();
}

/** After each sign-in: carries on for the same person, and stops for anyone else on a shared phone. */
export async function resumePush() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const { keep } = await api<{ keep: boolean }>("/api/v1/me/devices/resume", { method: "POST", body: { endpoint: subscription.endpoint } });
  if (!keep) await subscription.unsubscribe();
}
