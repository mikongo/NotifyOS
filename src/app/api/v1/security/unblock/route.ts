import { z } from "zod";
import { unblockAddress } from "@services/security-watch";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ ip: z.string().trim().min(2).max(64) }).strict();

export const POST = secured({ permission: "users.manage", body, status: 204 }, ({ user, body }) => unblockAddress(db, user, body.ip));
