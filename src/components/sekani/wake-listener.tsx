"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { workHeld } from "@/lib/client/busy";
import { PAUSED, useSwitch, WAKE, writeSwitch } from "./preferences";
import { heardWakePhrase } from "./wake-phrase";

type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean; maxAlternatives: number; phrases?: unknown;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null;
  start: () => void; abort: () => void;
};
type RecognitionClass = { new (): Recognition; available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string> };

const ON_DEVICE = "en-US";
/** Listens for Kenyan English, unless the person's own browser is set to another kind of English. */
const language = () => (/^en-(?!US$)[A-Z]{2}$/.test(navigator.language) ? navigator.language : "en-KE");
const GAP_MS = 150;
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
    let startedAt = 0;
    let faults = 0;

    // Only asks what is there: installing a language pack is left to the person's browser settings.
    void Promise.resolve(Recogniser.available?.({ langs: [ON_DEVICE], processLocally: true })).then((status) => { local = status === "available"; }).catch(() => undefined).finally(() => { ready = true; check(); });
    // So the page is there at once when they call.
    router.prefetch("/ai");

    function start() {
      const recogniser = new Recogniser!();
      recogniser.lang = local ? ON_DEVICE : language();
      recogniser.continuous = true;
      recogniser.interimResults = true;
      // The right name is often the second or third guess.
      recogniser.maxAlternatives = 5;
      if (local) {
        recogniser.processLocally = true;
        // Newer Chrome can be told to expect a name, but only on the device.
        const Phrase = (window as unknown as { SpeechRecognitionPhrase?: new (phrase: string, boost: number) => unknown }).SpeechRecognitionPhrase;
        try { if (Phrase) recogniser.phrases = ["Hi Sekani", "Hey Sekani", "Sekani"].map((phrase) => new Phrase(phrase, 6)); } catch { /* it works without */ }
      }
      recogniser.onresult = (event) => {
        if (running !== recogniser) return;
        faults = 0;
        const all = Array.from(event.results);
        for (let i = event.resultIndex; i < all.length; i++) {
          const guesses = Array.from(all[i], (guess) => guess.transcript);
          // "Hi" and the name can also arrive as two separate results.
          const before = i > 0 ? all[i - 1][0].transcript.split(/\s+/).slice(-1)[0] : "";
          if (!guesses.some((guess) => heardWakePhrase(guess, all[i].isFinal) || (before && heardWakePhrase(`${before} ${guess}`)))) continue;
          running = null;
          // Gives the microphone back before the conversation asks for it.
          notBefore = Date.now() + 1500;
          recogniser.abort();
          go.current();
          return;
        }
      };
      recogniser.onerror = ({ error }) => {
        if (error === "not-allowed" || error === "service-not-allowed") {
          writeSwitch(WAKE, false);
          window.dispatchEvent(new Event(WAKE_BLOCKED_EVENT));
        } else if (error !== "no-speech" && error !== "aborted") {
          // A dropped connection is usually back in a moment, so it waits longer only if it keeps failing.
          faults = Math.min(faults + 1, 5);
          notBefore = Date.now() + 1000 * faults;
        }
      };
      // Browsers stop listening after every pause. Anything said before it starts again is lost, so it starts at once.
      recogniser.onend = () => { if (running === recogniser) { running = null; setTimeout(check, GAP_MS); } };
      try { recogniser.start(); running = recogniser; startedAt = Date.now(); } catch { notBefore = Date.now() + 1000; }
    }

    // Sekani must not hear itself, and a hidden tab must not listen.
    function check() {
      if (!live || !ready) return;
      const wanted = !document.hidden && !workHeld();
      if (!wanted && running) { const old = running; running = null; old.abort(); }
      // Some browsers go deaf after minutes of quiet without saying so.
      if (running && Date.now() - startedAt > 60_000) { const old = running; running = null; old.abort(); }
      if (wanted && !running && Date.now() >= notBefore) start();
    }
    const timer = setInterval(check, 400);
    document.addEventListener("visibilitychange", check);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", check); const old = running; running = null; old?.abort(); };
  }, [on, paused, router]);

  return null;
}
