"use client";

import { PanelRightClose } from "@/components/icons";
import { useEffect, useState } from "react";
import { AgentChat, type Draft, type RosterAgent } from "@/components/agents/agent-chat";
import { ASK_EVENT, type AskDetail } from "@/components/agents/ask-button";
import { SekaniFrame, useSekaniDock } from "@/components/shell/sekani-frame";
import { Button } from "@/components/ui/button";

/** A department's agents, docked beside its pages. The page's buttons put a job here; the person presses Send. */
export function TeamPanel({ storageKey, description, initial, roster }: { storageKey: string; description: string; initial: string; roster: RosterAgent[] }) {
  const dock = useSekaniDock(storageKey, true);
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
    <SekaniFrame dock={dock} bare description={description}>
      <AgentChat
        initialAgent={initial}
        roster={roster}
        draft={draft}
        headerEnd={<Button variant="ghost" size="icon" aria-label="Minimise Sekani" onClick={() => dock.show(false)}><PanelRightClose className="size-4" /></Button>}
        intro={<><p>Describe a job, or pick a task on the page.</p><p className="mt-1 text-xs text-muted-foreground">Nothing is submitted, sent or paid by an agent.</p></>}
      />
    </SekaniFrame>
  );
}
