"use client";

import Image from "next/image";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "sekani-welcome";
/** When the greeting and buttons are up (matches .sw-actions in sekani-welcome.css). */
const READY_MS = 2700;
const READY_MS_REDUCED = 400;
const IDLE_CLOSE_MS = 9000;
const CLOSE_MS = 300;
const TAGLINE = "Talk to Sekani";
const MARK_SRC = "/brand/sekani-avatar.png";
const WORDMARK_SRC = "/brand/notify-labs-wordmark-light.png";
/** The longest the intro waits for its images before playing anyway. */
const PRELOAD_LIMIT_MS = 1500;

/** Loads and decodes the logo images, so the lion is on screen when its animation starts rather than popping in late. */
function preloadImages() {
  const load = (src: string) => new Promise<void>((resolve) => {
    const image = new window.Image();
    image.onload = () => { image.decode().then(() => resolve(), () => resolve()); };
    image.onerror = () => resolve();
    image.src = src;
  });
  return Promise.race([
    Promise.all([load(MARK_SRC), load(WORDMARK_SRC)]).then(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, PRELOAD_LIMIT_MS)),
  ]);
}

type Phase = "intro" | "ready" | "closing";

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Plays once after sign-in: the login form sets sessionStorage "sekani-welcome" = "pending",
 * and this overlay consumes the flag once its images have loaded (or after 1.5 s at most). Automated browsers skip it unless window.__SEKANI_WELCOME_FORCE is true.
 */
export function SekaniWelcome({ firstName, canTalk }: { firstName: string | null; canTalk: boolean }) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("intro");
  const dialogRef = useRef<HTMLDivElement>(null);
  const talkRef = useRef<HTMLButtonElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  const phaseRef = useRef<Phase>("intro");
  phaseRef.current = phase;

  // Decide whether to show. The flag is consumed inside the frame callback, not in the effect body,
  // so Strict Mode's mount/unmount/mount still opens the intro exactly once.
  useEffect(() => {
    let pending: string | null = null;
    try {
      pending = window.sessionStorage.getItem(STORAGE_KEY);
    } catch {
      return;
    }
    if (pending !== "pending") return;
    const forced = (window as unknown as { __SEKANI_WELCOME_FORCE?: boolean }).__SEKANI_WELCOME_FORCE === true;
    if (navigator.webdriver && !forced) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return;
    }
    // Strict Mode mounts twice; only the mount that is still current opens it and clears the flag.
    let cancelled = false;
    let frame = 0;
    void preloadImages().then(() => {
      if (cancelled) return;
      frame = window.requestAnimationFrame(() => {
        if (cancelled) return;
        window.sessionStorage.removeItem(STORAGE_KEY);
        setPhase("intro");
        setOpen(true);
      });
    });
    return () => { cancelled = true; window.cancelAnimationFrame(frame); };
  }, []);

  const close = useCallback(() => {
    if (phaseRef.current === "closing") return;
    phaseRef.current = "closing";
    setPhase("closing");
  }, []);

  const talk = useCallback(() => {
    if (phaseRef.current === "closing") return;
    window.dispatchEvent(new CustomEvent("sekani:open"));
    close();
  }, [close]);

  // Intro -> ready.
  useEffect(() => {
    if (!open || phase !== "intro") return;
    const timer = window.setTimeout(() => setPhase("ready"), prefersReducedMotion() ? READY_MS_REDUCED : READY_MS);
    return () => window.clearTimeout(timer);
  }, [open, phase]);

  // Focus the main action once the greeting is up.
  useEffect(() => {
    if (!open || phase !== "ready") return;
    (talkRef.current ?? skipRef.current)?.focus({ preventScroll: true });
  }, [open, phase]);

  // Closing -> unmount after the fade.
  useEffect(() => {
    if (phase !== "closing") return;
    const timer = window.setTimeout(() => setOpen(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // While open: lock scroll, Escape, focus trap, close after 9 s without interaction.
  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const previousOverflow = { html: html.style.overflow, body: document.body.style.overflow };
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    // Keep keyboard focus inside the dialog until the buttons are ready.
    dialogRef.current?.focus({ preventScroll: true });

    let idle = window.setTimeout(close, IDLE_CLOSE_MS);
    const resetIdle = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(close, IDLE_CLOSE_MS);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      resetIdle();
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLButtonElement>("button:not([disabled]):not([inert])"),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", resetIdle);
    window.addEventListener("pointermove", resetIdle);
    window.addEventListener("wheel", resetIdle, { passive: true });
    window.addEventListener("touchstart", resetIdle, { passive: true });
    return () => {
      window.clearTimeout(idle);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", resetIdle);
      window.removeEventListener("pointermove", resetIdle);
      window.removeEventListener("wheel", resetIdle);
      window.removeEventListener("touchstart", resetIdle);
      html.style.overflow = previousOverflow.html;
      document.body.style.overflow = previousOverflow.body;
    };
  }, [open, close]);

  if (!open) return null;

  const name = firstName?.trim();
  const ready = phase === "ready";

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Notify OS"
      data-testid="sekani-welcome"
      data-state={phase}
      tabIndex={-1}
      className="sw-overlay fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-sidebar px-6 py-10 text-sidebar-foreground outline-none"
    >
      <div className="flex w-full max-w-md flex-col items-center text-center">
        {/* Lion mark with a soft glow behind it */}
        <div className="relative size-24 sm:size-32">
          <div aria-hidden className="sw-glow pointer-events-none absolute -inset-[70%] rounded-full" />
          <Image
            src={MARK_SRC}
            alt=""
            unoptimized
            priority
            aria-hidden
            width={256}
            height={256}
            sizes="(min-width: 640px) 128px, 96px"
            draggable={false}
            className="sw-mark relative size-full rounded-full select-none"
          />
        </div>

        <Image
          src={WORDMARK_SRC}
          alt="Notify Labs"
          unoptimized
          priority
          width={664}
          height={163}
          sizes="(min-width: 640px) 240px, 184px"
          draggable={false}
          className="sw-wordmark mt-6 h-auto w-[184px] select-none sm:mt-8 sm:w-[240px]"
        />

        <div aria-hidden className="sw-rule mt-7 h-px w-24 sm:mt-9" />

        <h2 className="sw-greeting mt-6 text-2xl font-semibold tracking-tight text-balance sm:mt-7 sm:text-3xl">
          {name ? `Welcome, ${name}` : "Welcome"}
        </h2>
        <p className="sw-subtle mt-2 text-base sm:text-lg">
          <span className="sr-only">{TAGLINE}</span>
          <span aria-hidden>
            {Array.from(TAGLINE).map((char, index) => (
              <span key={index} className="sw-letter" style={{ "--sw-i": index } as CSSProperties}>
                {char}
              </span>
            ))}
          </span>
        </p>

        <div className="mt-9 flex w-full max-w-xs flex-col items-stretch gap-2 sm:max-w-none sm:flex-row sm:items-center sm:justify-center sm:gap-3">
          {canTalk ? (
            <button
              ref={talkRef}
              type="button"
              onClick={talk}
              inert={!ready}
              aria-hidden={!ready}
              className={cn(
                "sw-actions inline-flex h-11 items-center justify-center rounded-full bg-sidebar-primary px-6 text-sm font-medium text-sidebar-primary-foreground",
                "transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98]",
                "outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar",
              )}
            >
              Talk to Sekani
            </button>
          ) : null}
          <button
            ref={skipRef}
            type="button"
            onClick={close}
            className={cn(
              "sw-skip sw-skip-quiet inline-flex h-11 items-center justify-center rounded-full px-5 text-sm font-medium transition-colors",
              "outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar",
            )}
          >
            Skip
          </button>
        </div>
      </div>
    </div>
  );
}
