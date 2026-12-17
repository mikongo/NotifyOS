import { memorySummary } from "@services/agent-memory";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { AgentChat } from "@/components/agents/agent-chat";
import { PageHeader } from "@/components/forms";
import { Card, CardContent } from "@/components/ui/card";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AiNav } from "./ai-nav";

export default async function AiPage() {
  const user = await requireUser("agents.use");
  const memory = await memorySummary(db, user.id);
  const since = memory.since ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }).format(memory.since) : null;
  return (
    <section>
      <PageHeader title="Sekani" description="Sekani acts within your own permissions. Financial actions wait for someone else to approve them." />
      <AiNav canManage={hasPermission(user, "agents.manage")} />
      {/* On phones the chat fills the screen but stops above the floating voice button. */}
      <Card><CardContent className="flex h-[max(22rem,calc(100dvh-21.5rem))] flex-col sm:h-[32rem]"><AgentChat /></CardContent></Card>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" data-testid="sekani-memory">
        <p>
          {!memory.enabled ? "Memory is off: Sekani needs an OpenAI key with embeddings to remember past conversations."
            : memory.count === 0 ? "Sekani remembers your own conversations so it can follow up. Only you can see them."
              : `Sekani remembers ${memory.count} of your past ${memory.count === 1 ? "turn" : "turns"}${since ? ` since ${since}` : ""}, so it can follow up. Only you can see them.`}
        </p>
        {memory.count > 0 && <ActionButton url="/api/v1/sekani/memory" method="DELETE" label="Forget my conversations" variant="ghost" confirm="Sekani will forget everything it remembers from your past conversations. Your history stays. Continue?" />}
      </div>
    </section>
  );
}
