"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { workHeld } from "@/lib/client/busy";
import { PAUSED, useSwitch, WAKE, writeSwitch } from "./preferences";
import { heardWakePhrase } from "./wake-phrase";

type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null;
  start: () => void; abort: () => void;
};
type RecognitionClass = { new (): Recognition; available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string> };

const LANGUAGE = "en-US";
export const WAKE_EVENT = "sekani:wake";
export const WAKE_BLOCKED_EVENT = "sekani:wake-blocked";
/** Left for the Sekani page when the phrase was heard somewhere else. */
export const WAKE_PENDING = "notify.sekani.woken";

export const recognitionClass = () => (typeof window === "undefined" ? undefined
  : (window as unknown as { SpeechRecognition?: RecognitionClass }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: RecognitionClass }).webkitSpeechRecognition);

/**
 * Waits for "Hi Sekani" on any page, only while the person has switched it on and this tab is in front. It uses the
 * browser's speech service, on the device where the browser can. Nothing heard is kept or sent to Notify OS.
 */
export function WakeListener() {
  const [on] = useSwitch(WAKE, false);
  const [paused] = useSwitch(PAUSED, false);
  const pathname = usePathname();
  const router = useRouter();
  const go = useRef<() => void>(() => undefined);
  go.current = () => {
    // Closes the idle photo if it is up.
    window.dispatchEvent(new Event("pointermove"));
    if (pathname === "/ai") return void window.dispatchEvent(new Event(WAKE_EVENT));
    try { window.sessionStorage.setItem(WAKE_PENDING, String(Date.now())); } catch { /* storage can be blocked */ }
    router.push("/ai");
  };

  useEffect(() => {
    const Recogniser = recognitionClass();
    if (!on || paused || !Recogniser) return;
    let live = true;
    let local = false;
    let ready = false;
    let running: Recognition | null = null;
    let notBefore = 0;

    // Only asks what is there: installing a language pack is left to the person's browser settings.
    void Promise.resolve(Recogniser.available?.({ langs: [LANGUAGE], processLocally: true })).then((status) => { local = status === "available"; }).catch(() => undefined).finally(() => { ready = true; });

    function start() {
      const recogniser = new Recogniser!();
      recogniser.lang = LANGUAGE;
      recogniser.continuous = true;
      recogniser.interimResults = true;
      if (local) recogniser.processLocally = true;
      recogniser.onresult = (event) => {
        if (running !== recogniser) return;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (!heardWakePhrase(event.results[i][0].transcript)) continue;
          running = null;
          // Gives the microphone back before the conversation asks for it.
          notBefore = Date.now() + 3000;
          recogniser.abort();
          go.current();
          return;
        }
      };
      recogniser.onerror = ({ error }) => {
        if (error === "not-allowed" || error === "service-not-allowed") {
          writeSwitch(WAKE, false);
          window.dispatchEvent(new Event(WAKE_BLOCKED_EVENT));
        } else if (error !== "no-speech" && error !== "aborted") notBefore = Date.now() + 10_000;
      };
      recogniser.onend = () => { if (running === recogniser) running = null; };
      try { recogniser.start(); running = recogniser; } catch { notBefore = Date.now() + 5000; }
    }

    // Browsers end recognition on their own every so often, and Sekani must not hear itself, so this keeps it right.
    const timer = setInterval(() => {
      if (!live || !ready) return;
      const wanted = !document.hidden && !workHeld();
      if (!wanted && running) { const old = running; running = null; old.abort(); }
      if (wanted && !running && Date.now() >= notBefore) start();
    }, 700);
    return () => { live = false; clearInterval(timer); const old = running; running = null; old?.abort(); };
  }, [on, paused]);

  return null;
}
