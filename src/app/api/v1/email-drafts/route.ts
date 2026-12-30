import { z } from "zod";
import { startDraft } from "@services/email-drafts";
import { forbidden } from "@services/errors";
import { hasPermission } from "@services/rbac";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "email.write", body: z.object({ inReplyToId: S.id.optional() }).strict(), status: 201 }, ({ user, body }) => {
  if (!hasPermission(user, "email.read")) throw forbidden();
  return startDraft(db, user, body);
});
