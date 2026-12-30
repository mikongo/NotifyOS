import { z } from "zod";
import { leadFromEmail } from "@services/email-inbox";
import { forbidden } from "@services/errors";
import { hasPermission } from "@services/rbac";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ name: S.requiredText(200), company: S.optionalText(200), phone: S.optionalText(40), allowDuplicate: z.boolean().optional() }).strict();

export const POST = secured({ permission: "crm.write", body, status: 201 }, ({ user, params, body }) => {
  if (!hasPermission(user, "email.read")) throw forbidden();
  return leadFromEmail(db, user, S.id.parse(params.id), body);
});
