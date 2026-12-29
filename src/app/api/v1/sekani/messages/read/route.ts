import { z } from "zod";
import { markSekaniMessagesRead } from "@services/sekani-monitor";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(20) }).strict();

export const POST = secured({ permission: "authenticated", body, status: 204 }, async ({ user, body }) => {
  await markSekaniMessagesRead(db, user.id, body.ids);
});
