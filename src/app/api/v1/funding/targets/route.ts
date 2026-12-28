import { z } from "zod";
import { saveFundingTargets } from "@services/fundraising";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ year: z.coerce.number().int().min(2020).max(2100), currency: S.currency, amount: S.money, alreadyRaised: S.money, applications: z.coerce.number().int().min(0).max(1000) }).strict();

export const PUT = secured({ permission: "fundraising.approve", body }, async ({ user, body }) => { await saveFundingTargets(db, user, body); return body; });
