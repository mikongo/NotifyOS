import { z } from "zod";
import { settleUncertain } from "@services/email-drafts";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "email.send", body: z.object({ sent: z.boolean() }).strict(), status: 204 }, ({ user, params, body }) => settleUncertain(db, user, S.id.parse(params.id), body.sent));
