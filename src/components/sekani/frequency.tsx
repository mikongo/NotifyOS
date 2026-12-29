"use client";

import { useEffect, useRef } from "react";
import type { Meter } from "./use-sekani-voice";

const BARS = 40;

/** The sound itself, bar by bar. It lies flat unless someone is talking. */
export function Frequency({ meter, active }: { meter: Meter; active: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bars = [...(box.current?.children ?? [])] as HTMLElement[];
    const flat = () => bars.forEach((bar) => { bar.style.transform = "scaleY(0.04)"; });
    flat();
    if (!active || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const half = BARS / 2;
    const draw = () => {
      const heights = meter.bars(half);
      // Mirrored, so the voice opens out from the middle.
      bars.forEach((bar, i) => { bar.style.transform = `scaleY(${Math.max(0.04, heights[i < half ? half - 1 - i : i - half])})`; });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); flat(); };
  }, [active, meter]);
  return (
    <div ref={box} aria-hidden data-testid="sekani-frequency" data-active={active} className="flex h-14 items-center gap-[3px]">
      {Array.from({ length: BARS }, (_, i) => <span key={i} className="h-full flex-1 rounded-full bg-(--hud-good)" style={{ transform: "scaleY(0.04)" }} />)}
    </div>
  );
}
