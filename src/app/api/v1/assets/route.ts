import { z } from "zod";
import { createAsset, listAssets } from "@services/hr-onboarding";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "hr.read" }, ({ user }) => listAssets(db, user));

export const POST = secured({ permission: "hr.write", body: z.object(S.assetFields), status: 201 }, ({ user, body }) => createAsset(db, user, body));
