import { z } from "zod";
import { updatePlaybook } from "@services/playbooks";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "sales.write", body: z.object(S.playbookFields).partial(), status: 204 }, async ({ user, body, params }) => {
  await updatePlaybook(db, user, S.id.parse(params.id), body);
});
