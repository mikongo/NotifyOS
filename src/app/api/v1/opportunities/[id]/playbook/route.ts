import { dealChecklist, removeDealPlaybook, startDealPlaybook } from "@services/playbooks";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "sales.read" }, ({ user, params }) => dealChecklist(db, user, S.id.parse(params.id)));

export const POST = secured({ permission: "sales.write", body: S.startPlaybook, status: 201 }, ({ user, body, params }) => startDealPlaybook(db, user, S.id.parse(params.id), body.playbookId));

export const DELETE = secured({ permission: "sales.write", status: 204 }, async ({ user, params }) => {
  await removeDealPlaybook(db, user, S.id.parse(params.id));
});
