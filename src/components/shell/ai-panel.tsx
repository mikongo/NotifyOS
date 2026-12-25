"use client";

import { useEffect, useState } from "react";
import { AgentChat } from "@/components/agents/agent-chat";
import { SekaniMark } from "@/components/agents/sekani-mark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export function AiPanel() {
  const [open, setOpen] = useState(false);
  // The welcome intro, and anything else, can open Sekani with this event.
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("sekani:open", show);
    return () => window.removeEventListener("sekani:open", show);
  }, []);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {/* On the widest screens the Sekani strip at the side is the way in. */}
        <Button variant="ghost" size="icon" className="rounded-full xl:hidden" aria-label="Ask Sekani">
          <SekaniMark className="size-9" />
        </Button>
      </SheetTrigger>
      <SheetContent className="flex flex-col gap-0 overflow-hidden rounded-3xl border data-[side=right]:inset-y-3 data-[side=right]:right-3 data-[side=right]:h-auto data-[side=right]:w-[calc(100%-1.5rem)] data-[side=right]:rounded-3xl data-[side=right]:border sm:data-[side=right]:max-w-md">
        <SheetTitle className="sr-only">Sekani</SheetTitle>
        <SheetDescription className="sr-only">Briefings and actions, within your own permissions.</SheetDescription>
        <AgentChat headerEnd={<span className="w-8" />} />
      </SheetContent>
    </Sheet>
  );
}
