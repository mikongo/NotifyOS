"use client";

import { ActionButton } from "@/components/action-button";
import { FormDialog } from "@/components/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";

type Controls = { paused: boolean; spentUsd: string; dailyCapUsd: string; reached: boolean };

export function AgentControls({ controls }: { controls: Controls }) {
  const { paused, spentUsd, dailyCapUsd, reached } = controls;
  return (
    <Card className="mb-4" data-testid="agent-controls">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>All agents</CardTitle>
          <Badge variant={paused || reached ? "destructive" : "default"}>{paused ? "Paused" : reached ? "Limit reached" : "On"}</Badge>
        </div>
        <CardDescription>
          {paused ? "No agent can answer, look anything up or save anything. Sekani's scheduled checks still run, because they use no AI."
            : reached ? "Agents and voice start again at midnight in Nairobi, or when the limit is raised."
              : "Pausing stops every agent at its next step, Sekani's voice included."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p data-testid="agent-spend">USD {spentUsd} of USD {dailyCapUsd} spent on AI today</p>
        <div className="flex flex-wrap gap-2">
          <FormDialog
            trigger="Change daily limit"
            triggerVariant="outline"
            title="Daily AI spending limit"
            description="For the whole company, from midnight to midnight in Nairobi. The change is audited."
            fields={[{ name: "dailyCapUsd", label: "Limit, USD", required: true, defaultValue: dailyCapUsd, hint: "Such as 1.00. Work already under way can go slightly over." }]}
            onSubmit={(values) => api("/api/v1/agents/controls", { method: "PUT", body: { dailyCapUsd: values.dailyCapUsd.trim() } })}
          />
          <ActionButton
            url="/api/v1/agents/controls" method="PUT" body={{ paused: !paused }} label={paused ? "Resume all agents" : "Pause all agents"} variant={paused ? "default" : "outline"}
            confirm={paused ? undefined : "Every agent stops for everyone until an admin resumes them. Continue?"}
          />
        </div>
      </CardContent>
    </Card>
  );
}
