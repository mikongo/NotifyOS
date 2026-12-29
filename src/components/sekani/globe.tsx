"use client";

import { useEffect, useRef } from "react";
import type { Meter, Phase } from "./use-sekani-voice";

const POINTS = 620;
const RING_STEPS = 160;
const TURN = Math.PI * 2;

/** Evenly spread points on a ball. */
const SPHERE = Array.from({ length: POINTS }, (_, i) => {
  const y = 1 - (i / (POINTS - 1)) * 2;
  const angle = i * Math.PI * (3 - Math.sqrt(5));
  return { x: Math.cos(angle) * Math.sqrt(1 - y * y), y, z: Math.sin(angle) * Math.sqrt(1 - y * y) };
});

/** Sekani itself. It turns slowly on watch, draws in to listen, spins up to think, and its rings follow its voice. */
export function Globe({ phase, meter, paused }: { phase: Phase; meter: Meter; paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef({ phase, paused });
  state.current = { phase, paused };
  const redraw = useRef<() => void>(() => undefined);

  useEffect(() => {
    const element = canvas.current;
    const paint = element?.getContext("2d");
    if (!element || !paint) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const styles = getComputedStyle(element);
    const color = (name: string) => styles.getPropertyValue(name).trim();
    const glow = color("--hud-glow");
    const core = color("--hud-core");
    const good = color("--hud-good");
    let size = 0;
    let frame = 0;
    let last = 0;
    let spin = 0;
    let time = 0;
    let level = 0;
    let gather = 0;
    let speed = 0.12;

    function draw(now: number) {
      frame = 0;
      const { phase: mood, paused: off } = state.current;
      const step = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      const moving = !off && !still.matches;
      const thinking = mood === "thinking" || mood === "transcribing" || mood === "requesting";
      const ease = moving ? Math.min(1, step * 8) : 1;
      level += ((moving ? meter.level() : 0) - level) * Math.min(1, step * 14);
      speed += ((thinking ? 1.5 : mood === "speaking" ? 0.4 : 0.14) - speed) * ease;
      gather += ((mood === "listening" ? 1 : 0) - gather) * ease;
      if (moving) { spin += step * speed; time += step; }

      const middle = size / 2;
      const radius = size * (0.27 - gather * 0.025 + level * 0.025);
      const dim = off ? 0.35 : 1;
      paint!.clearRect(0, 0, size, size);

      const light = paint!.createRadialGradient(middle, middle, 0, middle, middle, radius * (0.75 + level * 0.6));
      light.addColorStop(0, glow);
      light.addColorStop(0.18, core);
      light.addColorStop(1, "transparent");
      paint!.globalAlpha = dim * (0.5 + level * 0.5);
      paint!.fillStyle = light;
      paint!.fillRect(0, 0, size, size);

      const cos = Math.cos(spin);
      const sin = Math.sin(spin);
      for (const point of SPHERE) {
        const x = point.x * cos - point.z * sin;
        const depth = point.x * sin + point.z * cos;
        const tilted = point.y * 0.94 - depth * 0.34;
        const near = (point.y * 0.34 + depth * 0.94 + 1) / 2;
        paint!.globalAlpha = dim * (0.12 + near * 0.8);
        paint!.fillStyle = near > 0.72 ? glow : good;
        const dot = size * (0.0012 + near * 0.0026);
        paint!.beginPath();
        paint!.arc(middle + x * radius, middle + tilted * radius, dot, 0, TURN);
        paint!.fill();
      }

      // The three rings carry the sound, so silence leaves them as plain circles.
      for (let ring = 0; ring < 3; ring++) {
        const base = radius * (1.2 + ring * 0.13);
        paint!.beginPath();
        for (let i = 0; i <= RING_STEPS; i++) {
          const angle = (i / RING_STEPS) * TURN;
          const wave = Math.sin(angle * (5 + ring * 2) + time * (3 + ring)) * Math.sin(angle * 3 - time * 2);
          const r = base + wave * size * (0.004 + level * 0.05);
          const x = middle + Math.cos(angle) * r;
          const y = middle + Math.sin(angle) * r;
          if (i) paint!.lineTo(x, y); else paint!.moveTo(x, y);
        }
        paint!.globalAlpha = dim * (0.6 - ring * 0.17);
        paint!.strokeStyle = ring === 1 ? core : glow;
        paint!.lineWidth = Math.max(1, size * 0.0028);
        paint!.stroke();
      }

      // Two arcs on the outside, the quickest sign that it is working something out.
      paint!.lineWidth = Math.max(1.5, size * 0.005);
      for (let arc = 0; arc < 2; arc++) {
        const from = time * (arc ? -0.5 : 0.35) * (thinking ? 5 : 1) + arc * 2;
        paint!.globalAlpha = dim * (thinking ? 0.95 : 0.4);
        paint!.strokeStyle = arc ? good : glow;
        paint!.beginPath();
        paint!.arc(middle, middle, radius * (1.62 + arc * 0.07), from, from + (arc ? 0.7 : 1.3));
        paint!.stroke();
      }
      paint!.globalAlpha = 1;
      if (moving) frame = requestAnimationFrame(draw);
    }

    const start = () => { if (!frame) { last = 0; frame = requestAnimationFrame(draw); } };
    redraw.current = start;
    const resize = new ResizeObserver(([entry]) => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      size = entry.contentRect.width;
      element.width = Math.round(size * ratio);
      element.height = Math.round(size * ratio);
      paint.setTransform(ratio, 0, 0, ratio, 0, 0);
      start();
    });
    resize.observe(element);
    still.addEventListener("change", start);
    return () => { cancelAnimationFrame(frame); resize.disconnect(); still.removeEventListener("change", start); redraw.current = () => undefined; };
  }, [meter]);

  useEffect(() => redraw.current(), [phase, paused]);

  return <canvas ref={canvas} aria-hidden data-testid="sekani-globe" data-phase={paused ? "paused" : phase} className="aspect-square w-full" />;
}
