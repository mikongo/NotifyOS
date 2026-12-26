import { employeeChecklists, startChecklist } from "@services/hr-onboarding";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "hr.read" }, ({ user, params }) => employeeChecklists(db, user, S.id.parse(params.id)));

export const POST = secured({ permission: "hr.write", body: S.startChecklist, status: 204 }, async ({ user, body, params }) => {
  await startChecklist(db, user, S.id.parse(params.id), body);
});
