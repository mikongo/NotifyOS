import { listFunding } from "@services/fundraising";
import { hasPermission } from "@services/rbac";
import { teamBoard } from "@services/team-board";
import { SupervisorBoard } from "@/components/agents/supervisor-board";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { label } from "../_components/labels";
import { FUNDRAISING_AGENTS } from "../_components/team";

export default async function FundraisingAgentsPage() {
  const user = await requireUser("fundraising.read");
  const [board, rows] = await Promise.all([teamBoard(db, user, "fundraising"), listFunding(db)]);
  // What each agent has to show: the records it is most concerned with.
  const work: Record<string, typeof rows> = {
    "opportunity-scout": rows.filter((r) => r.status === "NEW"),
    "opportunity-analyst": rows.filter((r) => r.status === "NEW"),
    "winning-strategist": rows.filter((r) => r.status === "PURSUING" || r.status === "PREPARING" || r.status === "IN_REVIEW"),
    "application-writer": rows.filter((r) => r.status === "PREPARING" || r.status === "IN_REVIEW"),
    "applications-coordinator": rows.filter((r) => r.status === "WAITING_APPROVAL" || r.status === "APPROVED" || r.status === "SUBMITTED"),
  };
  return (
      <SupervisorBoard
        title="Fundraising & Events"
        subtitle="Five agents find, study and prepare. You choose what to pursue, approve the version and send it."
        team="fundraising"
        board={board}
        agents={FUNDRAISING_AGENTS.map((agent) => ({ ...agent, work: work[agent.key].slice(0, 6).map((r) => ({ title: r.name, note: label(r.status), href: `/fundraising/${r.id}` })) }))}
        about=""
        inFlightLabel="Open"
        canAsk={hasPermission(user, "agents.use")}
        canPause={hasPermission(user, "fundraising.write")}
      />
  );
}
