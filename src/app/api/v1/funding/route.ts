import { z } from "zod";
import { listFunding, saveOpportunity } from "@services/fundraising";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  name: z.string().trim().min(1).max(200), kind: z.enum(["GRANT", "INVESTMENT", "COMPETITION", "SPEAKING", "RESEARCH", "EVENT"]),
  organiser: z.string().trim().min(1).max(200), officialLink: z.string().trim().url().max(500), deadline: S.date.nullable().optional(), amountSought: S.money.optional(), currency: S.currency.optional(),
}).strict();

export const GET = secured({ permission: "fundraising.read" }, () => listFunding(db));

export const POST = secured({ permission: "fundraising.write", body, status: 201 }, ({ user, body }) => saveOpportunity(db, user, body));
