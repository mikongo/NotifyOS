import { z } from "zod";
import { nudgePerson } from "@services/sekani-monitor";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ userId: z.string().uuid() }).strict();

export const POST = secured({ permission: "dashboard.read", body, status: 201, rateLimit: { limit: 30, windowSeconds: 60 } }, ({ user, body }) => nudgePerson(db, user, body.userId));
