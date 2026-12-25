"use client";

import { FileText } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { MARKETING_AGENTS, type AgentState } from "../_data/connections";
import { AskButton } from "./sekani-ask";

const STATUS = { done: "Done", "needs-you": "Needs you", waiting: "Waiting", ready: "Ready" } as const;

export function AgentBoard({ campaign, state }: { campaign: { name: string; detail: string; status: string } | null; state: Partial<Record<string, AgentState>> | null }) {
  const [selected, setSelected] = useState<(typeof MARKETING_AGENTS)[number]["key"]>(MARKETING_AGENTS[0].key);
  const agent = MARKETING_AGENTS.find((item) => item.key === selected)!;
  const work = state?.[selected]?.work ?? [];
  return (
    <section aria-label="Agents" className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-2 p-5">
        <div>
          <h2 className="text-lg font-semibold">{campaign?.name ?? "No current campaign"}</h2>
          <p className="text-sm text-muted-foreground">{campaign ? campaign.detail : "Create a campaign to give the agents something to work on."}</p>
        </div>
        {campaign && <span className="rounded-md bg-muted px-2.5 py-1 text-xs font-semibold">{campaign.status}</span>}
      </div>
      <div className="grid border-y sm:grid-cols-5">
        {MARKETING_AGENTS.map((item, index) => {
          const status = state?.[item.key]?.status;
          return (
            <button key={item.key} type="button" aria-pressed={selected === item.key} onClick={() => setSelected(item.key)} className={cn("border-b-2 p-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset sm:border-r sm:last:border-r-0", selected === item.key ? "border-b-primary bg-muted" : "border-b-transparent")}>
              <span className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted-foreground"><span className="flex size-5 items-center justify-center rounded-full bg-muted">{index + 1}</span>{status ? STATUS[status] : "Not connected"}</span>
              <span className="block text-sm font-semibold">{item.name}</span>
              <span className="block text-xs text-muted-foreground">{item.does}</span>
            </button>
          );
        })}
      </div>
      <div className="grid gap-6 p-5 md:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-semibold">{agent.name}: work so far</h3>
          {work.length === 0 ? <p className="text-sm text-muted-foreground">{state ? "Nothing saved for this campaign yet." : "Nothing to show. Agent work appears here once this agent is connected."}</p> : (
            <ul className="divide-y text-sm">
              {work.map((entry, index) => <li key={index} className="flex items-center justify-between gap-2 py-2"><span className="flex items-center gap-2"><FileText className="size-4" />{entry.href ? <Link href={entry.href} className="underline">{entry.title}</Link> : entry.title}</span><span className="text-xs text-muted-foreground">{entry.note}</span></li>)}
            </ul>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold">Give it a task</h3>
          <div className="space-y-2">
            {agent.tasks.map((task) => <AskButton key={task} agentKey={agent.key} message={campaign ? `${task} for the campaign "${campaign.name}".` : `${task}.`} className="w-full justify-start">{task}</AskButton>)}
          </div>
        </div>
      </div>
    </section>
  );
}
