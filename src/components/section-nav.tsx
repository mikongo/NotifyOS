"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function SectionNav({ label, items }: { label: string; items: { href: string; label: string; exact?: boolean; also?: string; waiting?: number }[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} data-print-hide className="mb-6 flex gap-1 overflow-x-auto border-b">
      {items.map((item) => {
        const active = (item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`)) || Boolean(item.also && new RegExp(item.also, "i").test(pathname));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn("flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap", active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {item.label}
            {Boolean(item.waiting) && <span className="rounded-full bg-waiting px-1.5 text-xs font-semibold text-waiting-foreground">{item.waiting}<span className="sr-only"> waiting</span></span>}
          </Link>
        );
      })}
    </nav>
  );
}
