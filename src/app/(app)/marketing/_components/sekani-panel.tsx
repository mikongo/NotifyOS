"use client";

import { PanelRightClose } from "@/components/icons";
import { useEffect, useState } from "react";
import { AgentChat, type Draft, type RosterAgent } from "@/components/agents/agent-chat";
import { SekaniFrame, useSekaniDock } from "@/components/shell/sekani-frame";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DEFAULT_AGENT_KEY, MARKETING_AGENTS } from "../_data/connections";
import { ASK_EVENT, type AskDetail } from "@/components/agents/ask-button";

/** "Agent" is the marketing team, which runs on Claude. "Assistant" is the OpenAI Sekani. */
const MODES = {
  agent: { label: "Agent", initial: "content-creator", roster: MARKETING_AGENTS.map((agent): RosterAgent => ({ key: agent.key, name: agent.name, description: agent.does })) },
  assistant: { label: "Assistant", initial: DEFAULT_AGENT_KEY, roster: [{ key: DEFAULT_AGENT_KEY, name: "Marketing assistant", description: "Campaigns and content plans" }] as RosterAgent[] },
} as const;
type Mode = keyof typeof MODES;

export function SekaniPanel({ campaignName }: { campaignName: string | null }) {
  const dock = useSekaniDock("notify.marketing.sekani", true);
  const { show } = dock;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mode, setMode] = useState<Mode>("agent");

  useEffect(() => {
    function onAsk(event: Event) {
      // The page's buttons are jobs for the team.
      setMode("agent");
      setDraft({ ...(event as CustomEvent<AskDetail>).detail });
      show(true);
    }
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, [show]);

  return (
    <SekaniFrame dock={dock} bare description="Your marketing agents">
      <AgentChat
        key={mode}
        initialAgent={MODES[mode].initial}
        roster={[...MODES[mode].roster]}
        draft={draft}
        headerEnd={<Button variant="ghost" size="icon" aria-label="Minimise Sekani" onClick={() => dock.show(false)}><PanelRightClose className="size-4" /></Button>}
        banner={
          <div className="space-y-1 border-b bg-card px-4 py-2 text-xs text-muted-foreground">
            <div role="group" aria-label="Who to talk to" className="flex gap-1 rounded-full bg-muted p-1">
              {(Object.keys(MODES) as Mode[]).map((item) => (
                <button key={item} type="button" aria-pressed={mode === item} onClick={() => { setDraft(null); setMode(item); }} className={cn("flex-1 rounded-full px-3 py-1 font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", mode === item && "bg-card text-foreground shadow-xs")}>{MODES[item].label}</button>
              ))}
            </div>
            {campaignName && <p>Working on <span className="font-semibold text-foreground">{campaignName}</span></p>}
          </div>
        }
        intro={<><p>Describe a job, or pick a task on the page.</p><p className="mt-1 text-xs text-muted-foreground">Anything an agent wants to send or spend waits for a person.</p></>}
      />
    </SekaniFrame>
  );
}
