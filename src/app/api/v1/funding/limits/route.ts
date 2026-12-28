import { z } from "zod";
import { saveWorkLimits } from "@services/fundraising-planning";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const count = z.coerce.number().int().min(1).max(20);
const body = z.object({ applications: count, reviews: count, selfTasks: count, fromHour: z.coerce.number().int().min(0).max(22), toHour: z.coerce.number().int().min(1).max(24) }).strict();

export const PUT = secured({ permission: "fundraising.approve", body }, async ({ user, body }) => { await saveWorkLimits(db, user, body); return body; });
