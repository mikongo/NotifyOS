"use client";

import { PanelRightClose } from "@/components/icons";
import { usePathname } from "next/navigation";
import { AgentChat } from "@/components/agents/agent-chat";
import { Button } from "@/components/ui/button";
import { SekaniFrame, useSekaniDock } from "./sekani-frame";

/**
 * Sekani at the side of every page, minimised until opened. Marketing has its own panel and the Sekani page is the chat
 * already. On small screens the "Ask Sekani" button above the page opens it, so no second button floats over the page.
 */
export function SekaniDock() {
  const pathname = usePathname();
  const dock = useSekaniDock("notify.sekani", false);
  if (!dock.wide || /^\/(marketing|fundraising|ai)(\/|$)/.test(pathname)) return null;
  return (
    <SekaniFrame dock={dock} bare description="Briefings and actions, within your own permissions.">
      <AgentChat headerEnd={<Button variant="ghost" size="icon" aria-label="Minimise Sekani" onClick={() => dock.show(false)}><PanelRightClose className="size-4" /></Button>} />
    </SekaniFrame>
  );
}
