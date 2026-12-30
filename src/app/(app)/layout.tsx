import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { WakeListener } from "@/components/sekani/wake-listener";
import { PushKeeper } from "@/components/shell/push-keeper";
import { SekaniDock } from "@/components/shell/sekani-dock";
import { SekaniWelcome } from "@/components/shell/sekani-welcome";
import { TopBar } from "@/components/shell/top-bar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { visibleNavKeys } from "@/lib/navigation";
import { requireUser } from "@/lib/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const visibleKeys = visibleNavKeys(user);
  const jar = await cookies();
  const sidebarOpen = jar.get("sidebar_state")?.value !== "false";
  const closedGroups = jar.get("sidebar_closed_groups")?.value.split(".").filter(Boolean) ?? [];
  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <AppSidebar visibleKeys={visibleKeys} closedGroups={closedGroups} user={{ name: user.name, email: user.email, roles: user.roles.map((r) => r.name), mfaEnabled: user.mfaEnabled }} />
      <SidebarInset className="min-w-0 overflow-x-clip">
        {/* SidebarInset is already the page's <main> landmark. Relative, so a page's own menu can sit in the top row. */}
        <div className="relative flex w-full min-w-0 flex-1 flex-col">
          <TopBar visibleKeys={visibleKeys} />
          <div className="w-full min-w-0 flex-1 p-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:p-6 lg:pt-5">{children}</div>
        </div>
      </SidebarInset>
      {visibleKeys.includes("ai") && <SekaniDock />}
      {visibleKeys.includes("ai") && <WakeListener />}
      <PushKeeper />
      <SekaniWelcome firstName={user.name?.trim().split(/\s+/)[0] || null} canTalk={visibleKeys.includes("ai")} />
    </SidebarProvider>
  );
}
