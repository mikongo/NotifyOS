"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const COUNT = 1300;
const CALM = 1;
const BUSY = 1.8;
const HOVERED = 6;

type Particle = { u: number[]; v: number[]; radius: number; angle: number; speed: number; phase: number; size: number; bright: boolean };

function randomDirection() {
  const z = Math.random() * 2 - 1;
  const turn = Math.random() * Math.PI * 2;
  const flat = Math.sqrt(1 - z * z);
  return [flat * Math.cos(turn), flat * Math.sin(turn), z];
}

/** Each particle circles the centre on its own tilted path, so all of them together hold the shape of a globe. */
function makeParticle(): Particle {
  const u = randomDirection();
  const other = randomDirection();
  const dot = u[0] * other[0] + u[1] * other[1] + u[2] * other[2];
  const w = other.map((value, i) => value - dot * u[i]);
  const length = Math.hypot(...w) || 1;
  return {
    u, v: w.map((value) => value / length),
    // Most sit near the surface, which gives the globe its outline without drawing one.
    radius: Math.random() < 0.6 ? 0.86 + Math.random() * 0.08 : 0.9 * Math.cbrt(Math.random()),
    angle: Math.random() * Math.PI * 2,
    speed: (0.12 + Math.random() * 0.3) * (Math.random() < 0.5 ? -1 : 1),
    phase: Math.random() * Math.PI * 2,
    size: 0.5 + Math.random() * 0.8,
    bright: Math.random() < 0.25,
  };
}

/** A borderless globe of drifting particles. They speed up under the pointer, and stay still for people who prefer less motion. */
export function ParticleGlobe({ busy = false, className }: { busy?: boolean; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hovered = useRef(false);
  const resting = useRef(CALM);

  useEffect(() => { resting.current = busy ? BUSY : CALM; }, [busy]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const styles = getComputedStyle(canvas);
    const main = styles.getPropertyValue("--supervisor-live");
    const bright = styles.getPropertyValue("--supervisor-foreground");
    const particles = Array.from({ length: COUNT }, makeParticle);
    let time = 0;

    const draw = () => {
      const scale = window.devicePixelRatio || 1;
      const size = Math.round(canvas.clientWidth * scale);
      if (canvas.width !== size) canvas.width = canvas.height = size;
      const half = size / 2;
      context.clearRect(0, 0, size, size);
      for (const p of particles) {
        const cos = Math.cos(p.angle);
        const sin = Math.sin(p.angle);
        const reach = p.radius * (1 + 0.05 * Math.sin(time * 0.9 + p.phase));
        const depth = (p.u[2] * cos + p.v[2] * sin) * reach;
        const near = (depth + 1) / 2;
        context.globalAlpha = 0.2 + 0.8 * near * near;
        context.fillStyle = p.bright ? bright : main;
        context.beginPath();
        context.arc(half + (p.u[0] * cos + p.v[0] * sin) * reach * half, half + (p.u[1] * cos + p.v[1] * sin) * reach * half, p.size * (0.5 + near * 0.7) * scale, 0, Math.PI * 2);
        context.fill();
      }
    };

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last = 0;
    let speed = resting.current;
    const tick = (now: number) => {
      // Capped, so coming back to the tab does not make everything jump.
      const seconds = Math.min((now - (last || now)) / 1000, 0.05);
      last = now;
      speed += ((hovered.current ? HOVERED : resting.current) - speed) * Math.min(seconds * 4, 1);
      time += seconds * speed;
      for (const p of particles) p.angle += p.speed * speed * seconds;
      draw();
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (still.matches) draw(); else frame = requestAnimationFrame(tick);
    };
    start();
    still.addEventListener("change", start);
    return () => { cancelAnimationFrame(frame); still.removeEventListener("change", start); };
  }, []);

  return (
    <canvas ref={canvasRef} aria-hidden data-testid="particle-globe" className={cn("size-40 rounded-full", className)}
      onPointerEnter={() => { hovered.current = true; }} onPointerLeave={() => { hovered.current = false; }} />
  );
}
