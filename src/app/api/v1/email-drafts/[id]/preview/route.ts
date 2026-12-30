import { draftPreview } from "@services/email-drafts";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "email.read" }, ({ user, params }) => draftPreview(db, user, S.id.parse(params.id)));
