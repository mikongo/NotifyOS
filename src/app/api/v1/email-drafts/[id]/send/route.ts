import { z } from "zod";
import { approveAndSend } from "@services/email-drafts";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const maxDuration = 120;

/** A person approves the exact version they read, and it goes. */
export const POST = secured({ permission: "email.send", body: z.object({ version: z.number().int().min(1) }).strict(), rateLimit: { limit: 60, windowSeconds: 3600, name: "email-send" } }, ({ user, params, body }) => approveAndSend(db, user, S.id.parse(params.id), body.version));
