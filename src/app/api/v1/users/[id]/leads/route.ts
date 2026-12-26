import { z } from "zod";
import { setLeadDepartments } from "@services/activity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ departments: z.array(z.string().max(64)).max(10) });

export const PUT = secured({ permission: "users.manage", body, status: 204 }, async ({ user, body, params }) => {
  await setLeadDepartments(db, user.id, z.string().uuid().parse(params.id), body.departments);
});
