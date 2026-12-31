import Link from "next/link";
import { listMarketingDrafts } from "@services/documents";
import { listCampaigns } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { teamBoard } from "@services/team-board";
import { SupervisorBoard } from "@/components/agents/supervisor-board";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { getCampaignAgentState } from "../_data/agent-state";
import { MARKETING_AGENTS } from "../_data/connections";
import { currentCampaign } from "../_data/summary";

export default async function MarketingAgentsPage() {
  const user = await requireUser("marketing.read");
  const current = currentCampaign(await listCampaigns(db));
  const [board, state, files] = await Promise.all([teamBoard(db, user, "marketing"), current ? getCampaignAgentState(user, current.id) : null, listMarketingDrafts(db, user)]);
  const detail = current && [titleCase(current.status), current.goal, current.channel, [formatDate(current.startDate), formatDate(current.endDate)].filter(Boolean).join(" to ")].filter(Boolean).join(" · ");
  return (
    <>
      <SupervisorBoard
        title="Marketing agents"
        subtitle={current ? `${current.name} · ${detail}` : "No current campaign. Create one to give the agents something to work on."}
        team="marketing"
        board={board}
        agents={MARKETING_AGENTS.map((agent) => ({ ...agent, tasks: [...agent.tasks], work: state?.[agent.key]?.work ?? [] }))}
        about={current ? ` for the campaign "${current.name}"` : ""}
        inFlightLabel="Posts in progress"
        canAsk={hasPermission(user, "agents.use")}
        canPause={hasPermission(user, "marketing.write")}
      />
      {files.length > 0 && (
        <Card className="mt-4" data-testid="agent-files">
          <CardHeader><CardTitle>Files the agents saved</CardTitle></CardHeader>
          <CardContent>
            <ul className="max-h-96 divide-y overflow-y-auto text-sm">
              {files.map((file) => (
                <li key={file.id} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/documents/${file.id}`} className="font-medium underline-offset-2 hover:underline">{file.title}</Link>
                  <span className="shrink-0 text-xs text-muted-foreground">{[file.category, formatDate(file.updatedAt)].filter(Boolean).join(" · ")}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
