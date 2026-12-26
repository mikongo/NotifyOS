import { z } from "zod";
import { removeChecklistItem, setChecklistItem } from "@services/hr-onboarding";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "hr.write", body: z.object({ done: z.boolean() }), status: 204 }, async ({ user, body, params }) => {
  await setChecklistItem(db, user, S.id.parse(params.id), body.done);
});

export const DELETE = secured({ permission: "hr.write", status: 204 }, async ({ user, params }) => {
  await removeChecklistItem(db, user, S.id.parse(params.id));
});
