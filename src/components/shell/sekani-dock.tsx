"use client";

import { usePathname } from "next/navigation";
import { AgentChat } from "@/components/agents/agent-chat";
import { SekaniFrame, useSekaniDock } from "./sekani-frame";

/**
 * Sekani at the side of every page, minimised until opened. Marketing has its own panel and the Sekani page is the chat
 * already. On small screens the top bar's "Ask Sekani" opens it, so no second button floats over the page.
 */
export function SekaniDock() {
  const pathname = usePathname();
  const dock = useSekaniDock("notify.sekani", false);
  if (!dock.wide || /^\/(marketing|ai)(\/|$)/.test(pathname)) return null;
  return (
    <SekaniFrame dock={dock} description="Briefings and actions, within your own permissions.">
      <div className="flex min-h-0 flex-1 flex-col p-4"><AgentChat /></div>
    </SekaniFrame>
  );
}
