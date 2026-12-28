"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { ChevronDown } from "@/components/icons";
import { useState } from "react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge,
  SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar";
import { activeNavItem, NAV_GROUPS, NAV_ITEMS } from "@/lib/navigation";
import { type MenuUser, UserMenu } from "./user-menu";

/** visibleKeys is computed on the server from the user's database roles. */
export function AppSidebar({ visibleKeys, user, closedGroups }: { visibleKeys: string[]; user: MenuUser; closedGroups: string[] }) {
  const pathname = usePathname();
  const { setOpenMobile, state, isMobile } = useSidebar();
  // The narrow icon strip has no headings, so it always shows every icon.
  const strip = !isMobile && state === "collapsed";
  const [closed, setClosed] = useState(closedGroups);
  function toggle(group: string) {
    const next = closed.includes(group) ? closed.filter((name) => name !== group) : [...closed, group];
    setClosed(next);
    // A cookie, so the server draws the menu the way it was left, with no jump as the page loads.
    document.cookie = `sidebar_closed_groups=${next.join(".")}; path=/; max-age=31536000; samesite=lax`;
  }
  const active = activeNavItem(pathname)?.key;
  const items = NAV_ITEMS.filter((item) => visibleKeys.includes(item.key));

  return (
    <Sidebar collapsible="icon" aria-label="Main navigation">
      <SidebarHeader className="border-b border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="Notify Labs" className="h-[68px] justify-center">
              <Link href="/" onClick={() => setOpenMobile(false)}>
                <Image
                  src="/brand/notify-labs-logo-light.png"
                  width={204}
                  height={65}
                  alt="Notify Labs"
                  className="h-auto w-[204px] group-data-[collapsible=icon]:hidden"
                />
                <Image src="/brand/sekani-mark.png" width={32} height={32} alt="Notify Labs" className="hidden size-8 group-data-[collapsible=icon]:block" />
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="pb-8">
        {NAV_GROUPS.map((group) => {
          const entries = items.filter((item) => item.group === group);
          if (entries.length === 0) return null;
          const open = strip || !closed.includes(group);
          return (
            <SidebarGroup key={group}>
              <SidebarGroupLabel asChild className="text-sidebar-foreground/60">
                <button type="button" aria-expanded={open} aria-controls={`nav-${group}`} disabled={strip} onClick={() => toggle(group)} className="w-full cursor-pointer justify-between hover:bg-sidebar-accent hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:pointer-events-none">
                  {group}
                  <ChevronDown aria-hidden className={`transition-transform motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
                </button>
              </SidebarGroupLabel>
              <SidebarGroupContent id={`nav-${group}`} hidden={!open}>
                <SidebarMenu>
                  {entries.map((item) => (
                    <SidebarMenuItem key={item.key}>
                      <SidebarMenuButton asChild isActive={active === item.key} tooltip={item.label}>
                        <Link href={item.href} onClick={() => setOpenMobile(false)}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {!item.built && <SidebarMenuBadge className="text-[10px] font-normal text-sidebar-foreground/60">Soon</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>
      {/* Stays at the foot; the menu fades as it scrolls underneath. */}
      <SidebarFooter className="relative z-10 border-t border-sidebar-border bg-sidebar shadow-[0_-12px_24px_-8px_var(--sidebar)] before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-10 before:bg-linear-to-t before:from-sidebar before:to-transparent">
        <UserMenu user={user} canSettings={items.some((item) => item.href === "/admin/settings")} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
