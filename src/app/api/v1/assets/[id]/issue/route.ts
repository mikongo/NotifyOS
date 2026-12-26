import { issueAsset } from "@services/hr-onboarding";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "hr.write", body: S.issueAsset, status: 204 }, async ({ user, body, params }) => {
  await issueAsset(db, user, S.id.parse(params.id), body);
});
