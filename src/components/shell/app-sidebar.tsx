"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "@/components/icons";
import { useState } from "react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge,
  SidebarMenuButton, SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar";
import { activeNavItem, NAV_GROUPS, NAV_ITEMS } from "@/lib/navigation";
import { useNavCounts } from "./use-nav-counts";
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
  const counts = useNavCounts();
  const active = activeNavItem(pathname)?.key;
  const items = NAV_ITEMS.filter((item) => visibleKeys.includes(item.key));

  return (
    <Sidebar variant="floating" collapsible="icon" aria-label="Main navigation">
      <SidebarHeader className="p-3 pb-1 group-data-[collapsible=icon]:p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="Notify Labs" className="gap-3 rounded-xl px-2">
              <Link href="/" onClick={() => setOpenMobile(false)}>
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sidebar-primary shadow-sm group-data-[collapsible=icon]:size-8">
                  {/* The mark is drawn in white, so it is used as a stencil here. */}
                  <span className="size-7 bg-sidebar-primary-foreground mask-[url(/brand/sekani-mark.png)] mask-contain mask-center mask-no-repeat" />
                </span>
                <span className="font-heading text-base font-semibold group-data-[collapsible=icon]:hidden">Notify Labs</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      {/* The foot of the list fades, so a cut-off row reads as "there is more". */}
      <SidebarContent className="mask-b-from-[calc(100%-2rem)] pb-8">
        {NAV_GROUPS.map((group) => {
          const entries = items.filter((item) => item.group === group);
          if (entries.length === 0) return null;
          const open = strip || !closed.includes(group);
          return (
            <SidebarGroup key={group} className="px-3 py-1 group-data-[collapsible=icon]:px-2">
              <SidebarGroupLabel asChild className="h-7 text-sidebar-foreground/75">
                <button type="button" aria-expanded={open} aria-controls={`nav-${group}`} disabled={strip} onClick={() => toggle(group)} className="group/heading w-full cursor-pointer justify-between hover:text-sidebar-foreground group-data-[collapsible=icon]:pointer-events-none">
                  {group}
                  <ChevronDown aria-hidden className={`transition motion-reduce:transition-none ${open ? "md:opacity-0 md:group-hover/heading:opacity-100 md:group-focus-visible/heading:opacity-100" : "-rotate-90"}`} />
                </button>
              </SidebarGroupLabel>
              <SidebarGroupContent id={`nav-${group}`} hidden={!open}>
                <SidebarMenu className="gap-0.5">
                  {entries.map((item) => (
                    <SidebarMenuItem key={item.key}>
                      <SidebarMenuButton
                        asChild isActive={active === item.key} tooltip={item.label}
                        className="h-10 gap-2.5 rounded-lg px-2.5 md:h-8 data-active:bg-sidebar-primary data-active:text-sidebar-primary-foreground data-active:shadow-sm data-active:hover:bg-sidebar-primary data-active:hover:text-sidebar-primary-foreground"
                      >
                        <Link href={item.href} aria-current={active === item.key ? "page" : undefined} onClick={() => setOpenMobile(false)}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {counts[item.key] > 0 && (
                        <SidebarMenuBadge
                          data-testid={`nav-count-${item.key}`}
                          className="top-1/2! right-2 -translate-y-1/2 rounded-full bg-sidebar-foreground/20 px-1.5 text-[11px] peer-data-active/menu-button:bg-sidebar-primary-foreground/12 peer-data-active/menu-button:text-sidebar-primary-foreground!"
                        >
                          {counts[item.key] > 99 ? "99+" : counts[item.key]}<span className="sr-only"> waiting for you</span>
                        </SidebarMenuBadge>
                      )}
                      {!item.built && <SidebarMenuBadge className="text-[10px] font-normal text-sidebar-foreground/60">Soon</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>
      <SidebarFooter className="p-3 group-data-[collapsible=icon]:p-2">
        <UserMenu user={user} canSettings={items.some((item) => item.href === "/admin/settings")} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
