"use client";

import { usePathname } from "next/navigation";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { AiPanel } from "./ai-panel";
import { GlobalSearch } from "./global-search";
import { NotificationCentre } from "./notification-centre";

/** No header bar: just the controls, on the page background. A page's own menu (SectionNav) sits between them. */
export function TopBar({ visibleKeys }: { visibleKeys: string[] }) {
  const pathname = usePathname();
  return (
    <header className="flex h-[52px] shrink-0 items-center gap-2 px-3 pt-3 sm:px-5">
      <SidebarTrigger aria-label="Toggle sidebar" className="glass size-10" />
      <div className="relative z-20 ml-auto flex items-center gap-2">
        <GlobalSearch visibleKeys={visibleKeys} />
        <NotificationCentre />
        {/* Marketing and Fundraising have their own Sekani panel, and the Sekani page is the chat already. */}
        {visibleKeys.includes("ai") && !/^\/(marketing|fundraising|ai)(\/|$)/.test(pathname) && <AiPanel />}
      </div>
    </header>
  );
}
