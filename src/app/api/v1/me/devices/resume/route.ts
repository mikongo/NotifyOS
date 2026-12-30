import { z } from "zod";
import { resumeDevice } from "@services/push";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { currentSessionId } from "@/lib/server/session";

const body = z.object({ endpoint: z.url().max(2000) }).strict();

/** Ties a device that is already on to this sign-in, or tells the browser to drop it. It never turns one on. */
export const POST = secured({ permission: "authenticated", body }, async ({ user, body }) => resumeDevice(db, { id: user.id, sessionId: await currentSessionId() }, body.endpoint));
