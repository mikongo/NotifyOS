import type { Area, AreaStatus } from "./types";

export const STATUS_COLOR: Record<AreaStatus, string> = { "on-track": "var(--hud-good)", watch: "var(--hud-watch)", behind: "var(--hud-behind)", unknown: "var(--hud-muted)" };
/** The further behind an area is, the closer it sits to the middle. */
const DISTANCE: Record<AreaStatus, number> = { behind: 18, watch: 28, unknown: 40, "on-track": 40 };

/** Each dot is one area of the business. The list beside it says the same in words. */
export function Radar({ areas }: { areas: Area[] }) {
  return (
    <div aria-hidden className="relative mx-auto aspect-square w-full max-w-52 overflow-hidden rounded-full border border-(--hud-line)" data-testid="sekani-radar">
      <div className="sekani-sweep absolute inset-0 rounded-full" />
      {[17, 33].map((inset) => <div key={inset} className="absolute rounded-full border border-(--hud-line)" style={{ inset: `${inset}%` }} />)}
      <div className="absolute inset-x-0 top-1/2 border-t border-(--hud-line)" />
      <div className="absolute inset-y-0 left-1/2 border-l border-(--hud-line)" />
      {areas.map((area, i) => {
        const angle = (i / areas.length) * Math.PI * 2 - Math.PI / 2;
        const color = STATUS_COLOR[area.status];
        return (
          <span key={area.key} className="absolute -mt-1 -ml-1 size-2 rounded-full" style={{ left: `${(50 + Math.cos(angle) * DISTANCE[area.status]).toFixed(2)}%`, top: `${(50 + Math.sin(angle) * DISTANCE[area.status]).toFixed(2)}%`, background: color }}>
            {(area.status === "behind" || area.status === "watch") && <span className="sekani-ping absolute inset-0 rounded-full" style={{ background: color, animationDelay: `${i * 0.3}s` }} />}
          </span>
        );
      })}
    </div>
  );
}
