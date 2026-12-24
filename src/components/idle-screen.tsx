"use client";

import { getImageProps } from "next/image";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { idleHeld } from "@/lib/client/busy";

/** How long without any activity before the screen is covered. */
export const IDLE_AFTER_MS = 2 * 60 * 1000;
/** The photo is fetched this long before it is needed, not on page load. */
const PRELOAD_MS = 15 * 1000;

const ACTIVITY = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
/** While the screen is up, these are swallowed, so that closing it does nothing to the page behind. */
const SWALLOW = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "touchstart", "touchend", "keydown", "keypress", "keyup", "wheel"] as const;

const playing = () => [...document.querySelectorAll("video")].some((video) => !video.paused && !video.ended);

const photo = () => getImageProps({ src: "/auth/idle-background.jpg", alt: "", width: 2560, height: 1600, sizes: "100vw" }).props;

/**
 * A photo over the whole screen after a quiet spell. It is not a lock: nobody is signed out and the page stays exactly as
 * it was underneath.
 */
export function IdleScreen() {
  const [shown, setShown] = useState(false);
  const last = useRef(0);
  const up = useRef(false);

  useEffect(() => {
    last.current = Date.now();
    let preloaded = false;
    let closing = false;
    let focus: HTMLElement | null = null;
    let hidden: HTMLElement[] = [];

    function open() {
      up.current = true;
      focus = document.activeElement as HTMLElement | null;
      // Everything behind is out of reach of the keyboard and screen readers while the screen is up.
      hidden = [...document.body.children].filter((node): node is HTMLElement => node instanceof HTMLElement && !node.inert && !node.hasAttribute("data-idle-screen"));
      hidden.forEach((node) => { node.inert = true; });
      setShown(true);
    }

    function close() {
      up.current = false;
      closing = false;
      hidden.forEach((node) => { node.inert = false; });
      hidden = [];
      setShown(false);
      focus?.focus({ preventScroll: true });
    }

    function swallow(event: Event) {
      if (!up.current) return;
      event.stopImmediatePropagation();
      if (event.cancelable) event.preventDefault();
      // A click or key press closes on release, so its second half cannot reach the page. The rest closes at once.
      if (event.type === "pointerdown" || event.type === "keydown" || event.type === "touchstart") closing = true;
      else if (event.type === "wheel" || event.type === "click" || event.type === "keyup" || event.type === "contextmenu" || event.type === "touchend") setTimeout(close, 0);
      else if (event.type === "pointerup") setTimeout(() => { if (up.current) close(); }, 50);
    }

    function activity(event: Event) {
      last.current = Date.now();
      // Moving the mouse or scrolling closes it too.
      if (up.current && !closing && (event.type === "pointermove" || event.type === "scroll")) close();
    }

    // The times are compared rather than counted, because browsers slow timers in hidden tabs.
    const timer = window.setInterval(() => {
      if (up.current) return;
      if (idleHeld() || playing()) { last.current = Date.now(); return; }
      const quiet = Date.now() - last.current;
      if (!preloaded && quiet >= IDLE_AFTER_MS - PRELOAD_MS) {
        preloaded = true;
        const { srcSet, sizes, src } = photo();
        Object.assign(new Image(), { sizes, srcset: srcSet, src });
      }
      if (quiet >= IDLE_AFTER_MS) open();
    }, 1000);

    const options = { capture: true, passive: false } as const;
    // Activity is recorded first: swallowing stops an event from reaching any listener added after it.
    ACTIVITY.forEach((name) => window.addEventListener(name, activity, { capture: true, passive: true }));
    SWALLOW.forEach((name) => window.addEventListener(name, swallow, options));
    return () => {
      window.clearInterval(timer);
      SWALLOW.forEach((name) => window.removeEventListener(name, swallow, options));
      ACTIVITY.forEach((name) => window.removeEventListener(name, activity, { capture: true }));
      hidden.forEach((node) => { node.inert = false; });
    };
  }, []);

  if (!shown) return null;
  const image = photo();
  return createPortal(
    <div data-idle-screen data-testid="idle-screen" className="pointer-events-auto fixed inset-0 z-[200] animate-in bg-auth-background duration-400 fade-in motion-reduce:animate-none">
      {/* eslint-disable @next/next/no-img-element -- getImageProps already resizes the photo; the rest is final artwork */}
      <img {...image} alt="" className="absolute inset-0 size-full object-cover" />
      <img src="/auth/notify-logo-dark.png" alt="Notify Labs" className="absolute top-[4vh] left-1/2 h-[7.8vh] w-auto -translate-x-1/2" />
      <img src="/auth/saying-one-line.svg" alt="Teamwork makes the dream work" className="absolute top-[13vh] left-1/2 w-[min(96vh,86vw)] max-w-none -translate-x-1/2" />
    </div>,
    document.body,
  );
}
