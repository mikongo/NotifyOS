import { addChecklistItem } from "@services/hr-onboarding";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "hr.write", body: S.checklistItem, status: 201 }, ({ user, body, params }) => addChecklistItem(db, user, S.id.parse(params.id), body));
