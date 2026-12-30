"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Bell, ChevronsUpDown, Download, LogOut, Mail, Settings, ShieldCheck, UserRound } from "@/components/icons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSidebar } from "@/components/ui/sidebar";
import { useInstall } from "@/lib/client/install";
import { dropSubscription } from "@/lib/client/push";
import { titleCase } from "@/lib/format";
import { signOutAction } from "@/lib/server/actions";

export type MenuUser = { name: string | null; email: string; roles: string[]; mfaEnabled: boolean };

function initials(name: string | null, email: string) {
  const parts = (name ?? email).trim().split(/[\s.@]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (name && parts[1] ? parts[1][0] : "")).toUpperCase();
}

/** The person signed in, at the foot of the sidebar. */
export function UserMenu({ user: { name, email, roles, mfaEnabled }, canSettings }: { user: MenuUser; canSettings: boolean }) {
  const [signingOut, startSignOut] = useTransition();
  const { isMobile, state, setOpenMobile } = useSidebar();
  const small = !isMobile && state === "collapsed";
  const app = useInstall();
  const [steps, setSteps] = useState(false);
  const leave = () => startSignOut(async () => {
    // Stops notifications on this device too. Signing out never waits long for it; the server forgets the device as well.
    await Promise.race([dropSubscription().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 2000))]);
    await signOutAction();
  });
  const role = roles.map(titleCase).join(", ") || "No roles yet";
  const face = (size: string) => (
    <Avatar className={size}>
      <AvatarFallback className="bg-tone-4 text-sm font-semibold text-tone-4-text">{initials(name, email)}</AvatarFallback>
    </Avatar>
  );
  const item = "gap-3 rounded-xl p-2.5";
  const icon = "flex size-9 shrink-0 items-center justify-center rounded-full bg-muted";
  const rows = [
    { href: "/account", icon: UserRound, label: "Account", note: "Password and profile" },
    { href: "/account", icon: ShieldCheck, label: "Two-step sign-in", note: mfaEnabled ? "On" : "Off, turn it on" },
    { href: "/account#phone", icon: Bell, label: "Phone notifications", note: "Get them when the app is closed" },
    { href: "/account", icon: Mail, label: "Email notifications", note: "Choose what is emailed" },
    ...(canSettings ? [{ href: "/admin/settings", icon: Settings, label: "System settings", note: "For the whole company" }] : []),
  ];
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="User menu" className={`flex w-full items-center gap-3 rounded-xl bg-sidebar-foreground/10 text-left hover:bg-sidebar-foreground/15 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none ${small ? "justify-center p-0" : "p-2.5"}`}>
        {face(small ? "size-8" : "size-10")}
        {!small && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-sidebar-accent-foreground">{name ?? email}</span>
              <span className="block truncate text-xs text-sidebar-foreground/70">{role}</span>
            </span>
            <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-sidebar-foreground/70" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" sideOffset={10} className="w-[min(19rem,calc(100vw-2rem))] rounded-3xl p-2 shadow-2xl">
        <div className="rounded-2xl bg-tone-1 p-4 text-tone-1-text">
          <div className="flex items-center gap-3">
            {face("size-14")}
            <div className="min-w-0">
              <p className="truncate font-heading text-lg font-semibold">{name ?? email}</p>
              <p className="truncate text-xs opacity-80">{email}</p>
            </div>
          </div>
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Roles">
            {(roles.length ? roles : ["No roles yet"]).map((entry) => <li key={entry} className="rounded-full bg-tone-3 px-2.5 py-0.5 text-xs font-medium text-tone-3-text">{titleCase(entry)}</li>)}
          </ul>
        </div>
        <div className="py-1">
          {rows.map((row) => (
            <DropdownMenuItem key={row.label} asChild className={item}>
              <Link href={row.href} onClick={() => setOpenMobile(false)}>
                <span className={icon}><row.icon className="size-4" /></span>
                <span className="min-w-0"><span className="block font-medium">{row.label}</span><span className="block text-xs text-muted-foreground">{row.note}</span></span>
              </Link>
            </DropdownMenuItem>
          ))}
          {!app.installed && (
            <DropdownMenuItem className={item} onSelect={async () => { if (!await app.install()) setSteps(true); }}>
              <span className={icon}><Download className="size-4" /></span>
              <span className="min-w-0"><span className="block font-medium">Install app</span><span className="block text-xs text-muted-foreground">Add Notify OS to your home screen</span></span>
            </DropdownMenuItem>
          )}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" className={item} disabled={signingOut} onSelect={leave}>
          <span className={icon}><LogOut className="size-4" /></span> {signingOut ? "Signing out..." : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={steps} onOpenChange={setSteps}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Notify OS to your home screen</DialogTitle>
          <DialogDescription>Your browser does not offer a one-press install here, so add it from the browser&apos;s menu.</DialogDescription>
        </DialogHeader>
        <dl className="space-y-3 text-sm">
          <div><dt className="font-semibold">iPhone or iPad (Safari)</dt><dd>Press Share, then Add to Home Screen.</dd></div>
          <div><dt className="font-semibold">Android (Chrome)</dt><dd>Open the three-dot menu, then Install app or Add to Home screen.</dd></div>
          <div><dt className="font-semibold">Computer (Chrome or Edge)</dt><dd>Press the install icon in the address bar, or find Install in the browser menu.</dd></div>
        </dl>
      </DialogContent>
    </Dialog>
    </>
  );
}
