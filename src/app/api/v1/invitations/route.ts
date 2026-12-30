import { z } from "zod";
import { deliverLink, sendEmail } from "@services/email";
import { emailTemplate } from "@services/email-template";
import { createInvitation, listInvitations } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { inviteLink } from "@/lib/server/links";

const body = z.object({
  email: z.string().email().max(254),
  name: z.string().trim().min(1).max(120).optional(),
  roles: z.array(z.string().max(64)).min(1).max(20),
});

export const GET = secured({ permission: "users.manage" }, () => listInvitations(db));

// Emailed when email is set up. The link also goes back to the admin, shown once, in case the email doesn't arrive.
export const POST = secured({ permission: "users.manage", body, status: 201 }, async ({ user, body }) => {
  const issued = await createInvitation(db, user, { email: body.email, name: body.name, roleNames: body.roles });
  const link = inviteLink(issued.token);
  const delivery = await deliverLink("invitation", issued.email, link, issued.expiresAt, user.name ?? user.email, async (message) => sendEmail(message, await emailTemplate(db)));
  return { id: issued.id, email: issued.email, expiresAt: issued.expiresAt, link, ...delivery };
});
