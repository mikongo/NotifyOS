import { z } from "zod";
import { agentControls, setAgentControls } from "@services/ai-spend";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  paused: z.boolean().optional(),
  dailyCapUsd: z.string().regex(/^\d{1,4}(\.\d{1,2})?$/, "Enter an amount such as 1.00").optional(),
}).strict();

export const GET = secured({ permission: "agents.manage" }, () => agentControls(db));

export const PUT = secured({ permission: "agents.manage", body }, ({ user, body }) => setAgentControls(db, user, body));
