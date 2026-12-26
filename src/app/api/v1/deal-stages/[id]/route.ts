import { completeStage, reopenStage } from "@services/playbooks";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "sales.write", body: S.completeDealStage, status: 204 }, async ({ user, body, params }) => {
  const id = S.id.parse(params.id);
  const { done, ...details } = body;
  if (done) await completeStage(db, user, id, details);
  else await reopenStage(db, user, id);
});
