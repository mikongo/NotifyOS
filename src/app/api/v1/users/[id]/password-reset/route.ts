import { z } from "zod";
import { deliverLink, sendEmail } from "@services/email";
import { emailTemplate } from "@services/email-template";
import { createPasswordReset } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { inviteLink } from "@/lib/server/links";

export const POST = secured({ permission: "users.manage", status: 201 }, async ({ user, params }) => {
  const userId = z.string().uuid().parse(params.id);
  const issued = await createPasswordReset(db, user, userId);
  const target = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const link = inviteLink(issued.token);
  const delivery = await deliverLink("reset", target.email, link, issued.expiresAt, null, async (message) => sendEmail(message, await emailTemplate(db)));
  return { id: issued.id, expiresAt: issued.expiresAt, link, email: target.email, ...delivery };
});
