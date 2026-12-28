import { z } from "zod";
import { updateAsset } from "@services/hr-onboarding";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "hr.write", body: z.object(S.assetFields).partial().extend({ retired: z.boolean().optional() }), status: 204 }, async ({ user, body, params }) => {
  await updateAsset(db, user, S.id.parse(params.id), body);
});
