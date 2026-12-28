import { z } from "zod";
import { removePlaybookStage, updatePlaybookStage } from "@services/playbooks";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "sales.write", body: z.object(S.playbookStageFields).partial().extend({ move: z.enum(["up", "down"]).optional() }), status: 204 }, async ({ user, body, params }) => {
  await updatePlaybookStage(db, user, S.id.parse(params.id), body);
});

export const DELETE = secured({ permission: "sales.write", status: 204 }, async ({ user, params }) => {
  await removePlaybookStage(db, user, S.id.parse(params.id));
});
