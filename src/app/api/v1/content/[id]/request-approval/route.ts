import { z } from "zod";
import { requestContentApproval } from "@services/marketing";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "marketing.write", body: z.object(S.contentApprovalFields), status: 201 }, ({ user, body, params }) =>
  requestContentApproval(db, user, S.id.parse(params.id), body));
