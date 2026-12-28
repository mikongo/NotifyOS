"use client";

import { PanelRightClose } from "@/components/icons";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { SekaniMark } from "@/components/agents/sekani-mark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";

const WIDE = "(min-width: 80rem)";

/** Whether the panel is docked, remembered in this browser only, and whether it is open over the page on small screens. */
export function useSekaniDock(storeKey: string, openByDefault: boolean) {
  const wide = useSyncExternalStore(
    (notify) => { const query = window.matchMedia(WIDE); query.addEventListener("change", notify); return () => query.removeEventListener("change", notify); },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
  const [docked, setDocked] = useState(openByDefault);
  const [overlay, setOverlay] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storeKey);
      if (saved) setDocked(saved === "open");
    } catch { /* storage can be blocked */ }
  }, [storeKey]);

  const show = useCallback((open: boolean) => {
    if (!window.matchMedia(WIDE).matches) return setOverlay(open);
    setDocked(open);
    try { window.localStorage.setItem(storeKey, open ? "open" : "closed"); } catch { /* storage can be blocked */ }
  }, [storeKey]);

  return { wide, docked, overlay, setOverlay, show };
}

/** The panel itself: a column at the side of wide screens, and a sheet over the page on small ones. */
export function SekaniFrame({ dock, description, floatingOpener = true, bare = false, children }: { dock: ReturnType<typeof useSekaniDock>; description: string; floatingOpener?: boolean; bare?: boolean; children: ReactNode }) {
  // Once opened, the panel stays mounted when minimised, so the conversation is still there.
  const [opened, setOpened] = useState(false);
  useEffect(() => { if (dock.docked) setOpened(true); }, [dock.docked]);

  const body = (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {!bare && (
        <div className="flex items-center gap-3 border-b bg-card p-4">
          <SekaniMark className="size-9" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Sekani</h2>
            <p className="text-xs text-muted-foreground">{description}</p>
          </div>
          <Button variant="ghost" size="icon" aria-label="Minimise Sekani" onClick={() => dock.show(false)}><PanelRightClose className="size-4" /></Button>
        </div>
      )}
      {children}
    </div>
  );

  const opener = (
    <button type="button" onClick={() => dock.show(true)} aria-label="Open Sekani" className="flex flex-col items-center gap-1 rounded-full text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
      <SekaniMark className="size-11" />
      <span>Sekani</span>
    </button>
  );

  if (!dock.wide) {
    return (
      <div data-print-hide>
        {floatingOpener && <div className="fixed right-4 bottom-20 z-30">{opener}</div>}
        <Sheet open={dock.overlay} onOpenChange={dock.setOverlay}>
          <SheetContent className="w-[340px] max-w-full gap-0 p-0 [&>button]:hidden">
            <SheetTitle className="sr-only">Sekani</SheetTitle>
            <SheetDescription className="sr-only">{description}</SheetDescription>
            {body}
          </SheetContent>
        </Sheet>
      </div>
    );
  }
  return (
    <aside data-print-hide data-sekani={dock.docked ? "open" : "closed"} aria-label="Sekani" className={dock.docked ? "fixed inset-y-0 right-0 z-30 w-[340px] border-l" : "fixed inset-y-0 right-0 z-30 flex w-16 justify-center border-l bg-background pt-2"}>
      {(dock.docked || opened) && <div className={dock.docked ? "h-full" : "hidden"}>{body}</div>}
      {!dock.docked && <div>{opener}</div>}
    </aside>
  );
}
