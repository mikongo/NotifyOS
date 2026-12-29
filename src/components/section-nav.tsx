"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export function SectionNav({ label, items }: { label: string; items: { href: string; label: string; exact?: boolean; also?: string; waiting?: number }[] }) {
  const pathname = usePathname();
  const nav = useRef<HTMLElement>(null);
  // On a phone the tabs scroll sideways, so bring the open one into view. Only the tabs move, never the page.
  useEffect(() => {
    const tab = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav.current && tab) nav.current.scrollLeft = tab.offsetLeft - (nav.current.clientWidth - tab.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav ref={nav} aria-label={label} data-print-hide className="relative mb-4 flex gap-1 overflow-x-auto border-b sm:mb-6">
      {items.map((item) => {
        const active = (item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`)) || Boolean(item.also && new RegExp(item.also, "i").test(pathname));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn("flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-sm sm:px-3.5 sm:py-2.5 whitespace-nowrap", active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {item.label}
            {Boolean(item.waiting) && <span className="rounded-full bg-waiting px-1.5 text-xs font-semibold text-waiting-foreground">{item.waiting}<span className="sr-only"> waiting</span></span>}
          </Link>
        );
      })}
    </nav>
  );
}
