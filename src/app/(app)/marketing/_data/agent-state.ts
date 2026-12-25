import { marketingAgentWork } from "@services/marketing-agent-work";
import type { AuthUser } from "@services/rbac";
import { db } from "@/lib/server/db";

/** Where each agent has got to on a campaign. Kept apart from connections.ts, which the browser also loads. */
export function getCampaignAgentState(viewer: AuthUser, campaignId: string) {
  return marketingAgentWork(db, viewer, campaignId);
}
