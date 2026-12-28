import { z } from "zod";
import { createPlaybook, listPlaybooks } from "@services/playbooks";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "sales.read" }, ({ user }) => listPlaybooks(db, user));

// The service also needs approvals.decide: only a director changes a playbook.
export const POST = secured({ permission: "sales.write", body: z.object(S.playbookFields), status: 201 }, ({ user, body }) => createPlaybook(db, user, body));
