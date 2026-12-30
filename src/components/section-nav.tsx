"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; exact?: boolean; also?: string; waiting?: number };
type Place = { left: number; width: number };

/** Where the highlight was last, so it still slides on pages that draw the menu again. */
const lastPlace = new Map<string, Place>();
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A page's own menu. On a computer it sits in the middle of the top row, beside the search and bell, which TopBar draws.
 * Smaller screens have no room there, so it is the row below. A long menu scrolls sideways inside its bar.
 */
export function SectionNav({ label, items }: { label: string; items: Item[] }) {
  const pathname = usePathname();
  const scroller = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(() => lastPlace.get(label) ?? null);
  // Moves at once on a press, rather than when the next page has loaded.
  const [pressed, setPressed] = useState<string | null>(null);
  useEffect(() => setPressed(null), [pathname]);

  const current = items.find((item) => (item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`)) || Boolean(item.also && new RegExp(item.also, "i").test(pathname)));
  const shown = pressed ?? current?.href;

  useBrowserLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const fades = () => {
      box.toggleAttribute("data-more-before", box.scrollLeft > 1);
      box.toggleAttribute("data-more-after", box.scrollLeft < box.scrollWidth - box.clientWidth - 1);
    };
    const measure = () => {
      const tab = box.querySelector<HTMLElement>("[data-shown]");
      const next = tab ? { left: tab.offsetLeft, width: tab.offsetWidth } : null;
      if (next) lastPlace.set(label, next); else lastPlace.delete(label);
      setPlace((was) => (was?.left === next?.left && was?.width === next?.width ? was : next));
      fades();
    };
    measure();
    const tab = box.querySelector<HTMLElement>("[data-shown]");
    // Only the menu moves, never the page.
    if (tab) box.scrollTo({ left: tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    // A mouse wheel only goes up and down, so it is turned sideways while there is more to see.
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const before = box.scrollLeft;
      box.scrollLeft += event.deltaY;
      if (box.scrollLeft !== before) event.preventDefault();
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    for (const link of box.children) sizes.observe(link);
    box.addEventListener("scroll", fades, { passive: true });
    box.addEventListener("wheel", wheel, { passive: false });
    return () => { sizes.disconnect(); box.removeEventListener("scroll", fades); box.removeEventListener("wheel", wheel); };
  }, [label, shown, items.length]);

  return (
    <nav
      aria-label={label} data-print-hide
      className="glass mx-auto mb-4 w-fit max-w-full rounded-full p-1 lg:absolute lg:top-3 lg:left-1/2 lg:z-10 lg:mb-0 lg:max-w-[calc(100%-21rem)] lg:-translate-x-1/2 xl:max-w-[calc(100%-15rem)]"
    >
      <div ref={scroller} className="section-tabs no-scrollbar relative flex overflow-x-auto rounded-full">
        {place && <span aria-hidden data-testid="section-highlight" className="absolute inset-y-0 left-0 rounded-full bg-primary shadow-sm transition-[translate,width] duration-300 ease-out motion-reduce:transition-none" style={{ width: place.width, translate: `${place.left}px 0` }} />}
        {items.map((item) => {
          const on = shown === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              data-shown={on || undefined}
              aria-current={current === item ? "page" : undefined}
              onClick={(event) => { if (!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) setPressed(item.href); }}
              className={cn(
                "relative flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors duration-300 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset lg:h-8 lg:px-3",
                on ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                // Before the highlight has been measured, the open tab carries its own.
                on && !place && "bg-primary",
              )}
            >
              {item.label}
              {Boolean(item.waiting) && <span className="rounded-full bg-waiting px-1.5 text-xs font-semibold text-waiting-foreground">{item.waiting}<span className="sr-only"> waiting</span></span>}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
