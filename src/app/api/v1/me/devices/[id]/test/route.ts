import { z } from "zod";
import { sendTestPush } from "@services/push";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "authenticated", rateLimit: { limit: 60, windowSeconds: 600 } }, ({ user, params }) => sendTestPush(db, user.id, z.uuid().parse(params.id)));
