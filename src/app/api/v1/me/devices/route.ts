import { z } from "zod";
import { addDevice, listDevices } from "@services/push";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { currentSessionId } from "@/lib/server/session";

const key = z.string().regex(/^[\w-]+=*$/).max(200);
const body = z.object({ endpoint: z.url().max(2000), keys: z.object({ p256dh: key, auth: key }).strict(), serverKey: z.string().max(200) }).strict();

/** The caller's own devices. A device's address and keys are never returned. */
export const GET = secured({ permission: "authenticated" }, ({ user }) => listDevices(db, user.id));

export const POST = secured({ permission: "authenticated", body, status: 201, rateLimit: { limit: 60, windowSeconds: 600 } }, async ({ req, user, body }) =>
  addDevice(db, { id: user.id, sessionId: await currentSessionId() }, { ...body, userAgent: req.headers.get("user-agent") ?? "" }));
