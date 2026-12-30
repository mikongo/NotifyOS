import { z } from "zod";
import { setInboxReading } from "@services/email-inbox";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PUT = secured({ permission: "integrations.manage", body: z.object({ on: z.boolean() }).strict(), status: 204 }, ({ user, body }) => setInboxReading(db, user, body.on));
