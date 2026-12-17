import { forgetMemories, memorySummary } from "@services/agent-memory";
import { audit } from "@services/audit";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const dynamic = "force-dynamic";

/** Always the caller's own memory: there is no way to read or clear someone else's. */
export const GET = secured({ permission: "agents.use" }, ({ user }) => memorySummary(db, user.id));

export const DELETE = secured({ permission: "agents.use", rateLimit: { limit: 10, windowSeconds: 60 } }, async ({ user }) => {
  const result = await forgetMemories(db, user.id);
  await audit(db, { actorId: user.id, action: "sekani.memory_cleared", entity: "User", entityId: user.id, meta: result });
  return result;
});
