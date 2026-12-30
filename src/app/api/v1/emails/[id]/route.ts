import { z } from "zod";
import { updateInboxEmail } from "@services/email-inbox";
import { forbidden } from "@services/errors";
import { hasPermission } from "@services/rbac";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ handled: z.boolean().optional(), priority: z.enum(["URGENT", "NEEDS_REPLY", "INFO", "IGNORE"]).optional(), opportunityId: S.id.nullable().optional() }).strict();

export const PATCH = secured({ permission: "email.write", body, status: 204 }, ({ user, params, body }) => {
  if (!hasPermission(user, "email.read")) throw forbidden();
  return updateInboxEmail(db, user, S.id.parse(params.id), body);
});
