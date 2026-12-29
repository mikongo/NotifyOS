import { memorySummary } from "@services/agent-memory";
import { openAiConfigured } from "@services/openai";
import { refreshConfig } from "@services/integration-config";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { DatabaseNotice } from "@/components/database-notice";
import { SekaniConsole } from "@/components/sekani/console";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { AiNav } from "./ai-nav";

/** Everyone may open this, because Sekani can have a message for anyone. Only agents.use shows more than that. */
export default async function AiPage() {
  const user = await requireUser();
  const canTalk = hasPermission(user, "agents.use");
  await refreshConfig(db);
  if (!canTalk) return <><DatabaseNotice feature="sekani" /><SekaniConsole canTalk={false} serverVoice={false} /></>;
  const memory = await memorySummary(db, user.id);
  const since = memory.since ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }).format(memory.since) : null;
  return (
    <section>
      <AiNav canManage={hasPermission(user, "agents.manage")} />
      <DatabaseNotice feature="sekani" />
      <SekaniConsole canTalk serverVoice={openAiConfigured()} />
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
