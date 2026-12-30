import { z } from "zod";
import { attachmentInput, discardDraft, saveEmailDraft } from "@services/email-drafts";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const people = z.array(z.string().trim().toLowerCase().email("Enter a valid email address").max(254)).max(20);
// One line only, so nothing typed here can add a header to the email.
const body = z.object({
  version: z.number().int().min(1), to: people, cc: people, subject: z.string().trim().max(300).regex(/^[^\r\n]*$/, "Use one line"), body: z.string().trim().max(20_000), attachments: z.array(attachmentInput).max(10),
}).strict();

export const PUT = secured({ permission: "email.write", body }, ({ user, params, body }) => saveEmailDraft(db, user, S.id.parse(params.id), body));
export const DELETE = secured({ permission: "email.write", status: 204 }, ({ user, params }) => discardDraft(db, user, S.id.parse(params.id)));
