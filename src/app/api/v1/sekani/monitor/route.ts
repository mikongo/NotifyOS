import { z } from "zod";
import { saveMonitorSettings } from "@services/sekani-monitor";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time such as 08:00");
const body = z.object({ enabled: z.boolean(), startOfDay: time, dueSoon: time, endOfDay: time }).strict();

export const PUT = secured({ permission: "agents.manage", body }, ({ user, body }) => saveMonitorSettings(db, user, body));
