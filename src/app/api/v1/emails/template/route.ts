import { z } from "zod";
import { saveTemplateText } from "@services/email-template";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ signOff: S.requiredText(100), details: z.string().trim().max(600), picture: z.enum(["logo", "own", "none"]) }).strict();

export const PUT = secured({ permission: "email.send", body, status: 204 }, ({ user, body }) => saveTemplateText(db, user, body));
