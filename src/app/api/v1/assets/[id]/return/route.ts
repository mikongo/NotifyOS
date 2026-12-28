import { returnAsset } from "@services/hr-onboarding";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "hr.write", status: 204 }, async ({ user, params }) => {
  await returnAsset(db, user, S.id.parse(params.id));
});
