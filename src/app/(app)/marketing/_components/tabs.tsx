"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/marketing", label: "Overview" },
  { href: "/marketing/campaigns", label: "Campaigns" },
  { href: "/marketing/content", label: "Content calendar" },
  { href: "/marketing/approvals", label: "Approvals" },
];

export function MarketingTabs({ waiting }: { waiting: number }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Marketing sections" data-print-hide className="mb-6 flex gap-1 overflow-x-auto border-b">
      {TABS.map((tab) => {
        // A single campaign's page belongs under Campaigns.
        const active = tab.href === "/marketing" ? pathname === tab.href : pathname.startsWith(tab.href) || (tab.href === "/marketing/campaigns" && /^\/marketing\/[0-9a-f-]{36}$/i.test(pathname));
        return (
          <Link key={tab.href} href={tab.href} aria-current={active ? "page" : undefined} className={cn("flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap", active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {tab.label}
            {tab.href === "/marketing/approvals" && waiting > 0 && <span className="rounded-full bg-waiting px-1.5 text-xs font-semibold text-waiting-foreground">{waiting}<span className="sr-only"> waiting</span></span>}
          </Link>
        );
      })}
    </nav>
  );
}
