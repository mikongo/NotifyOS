import { saveTemplatePicture } from "@services/email-template";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { readUpload } from "@/lib/server/uploads";

export const POST = secured({ permission: "email.send", status: 204, rateLimit: { limit: 20, windowSeconds: 600, name: "email-picture" } }, async ({ user, req }) => saveTemplatePicture(db, user, (await readUpload(req)).bytes));
