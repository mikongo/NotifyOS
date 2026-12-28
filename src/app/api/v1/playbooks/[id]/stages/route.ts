import { z } from "zod";
import { addPlaybookStage } from "@services/playbooks";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "sales.write", body: z.object(S.playbookStageFields), status: 201 }, ({ user, body, params }) => addPlaybookStage(db, user, S.id.parse(params.id), body));
