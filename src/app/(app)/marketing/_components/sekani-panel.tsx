"use client";

import { PanelRightClose } from "lucide-react";
import { useEffect, useState } from "react";
import { AgentChat, type Draft, type RosterAgent } from "@/components/agents/agent-chat";
import { SekaniFrame, useSekaniDock } from "@/components/shell/sekani-frame";
import { Button } from "@/components/ui/button";
import { DEFAULT_AGENT_KEY, MARKETING_AGENTS } from "../_data/connections";
import { ASK_EVENT, type AskDetail } from "./sekani-ask";

const ROSTER: RosterAgent[] = [
  { key: DEFAULT_AGENT_KEY, name: "Sekani picks the agent", description: "Sends the job to the Marketing agent" },
  ...MARKETING_AGENTS.map((agent) => ({ key: agent.key, name: agent.name, description: agent.does })),
];

export function SekaniPanel({ campaignName }: { campaignName: string | null }) {
  const dock = useSekaniDock("notify.marketing.sekani", true);
  const { show } = dock;
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    function onAsk(event: Event) {
      setDraft({ ...(event as CustomEvent<AskDetail>).detail });
      show(true);
    }
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, [show]);

  return (
    <SekaniFrame dock={dock} bare description="Your marketing agents">
      <AgentChat
        initialAgent={DEFAULT_AGENT_KEY}
        roster={ROSTER}
        draft={draft}
        headerEnd={<Button variant="ghost" size="icon" aria-label="Minimise Sekani" onClick={() => dock.show(false)}><PanelRightClose className="size-4" /></Button>}
        banner={campaignName ? <p className="border-b bg-card px-4 py-2 text-xs text-muted-foreground">Working on <span className="font-semibold text-foreground">{campaignName}</span></p> : null}
        intro={<><p>Describe a job, or pick a task on the page.</p><p className="mt-1 text-xs text-muted-foreground">Anything an agent wants to send or spend waits for a person.</p></>}
      />
    </SekaniFrame>
  );
}
