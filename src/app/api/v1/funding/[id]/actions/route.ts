import { z } from "zod";
import { answerTransfer, decideLater, setBlockers, markSubmitted, offerTransfer, pass, pursue, recordResult, requestFundingApproval } from "@services/fundraising";
import { bookWorkTime } from "@services/fundraising-planning";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const hours = z.coerce.number().int().min(1);
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pursue"), ownerId: S.id, estimatedHours: hours.max(500).optional(), hoursPerWeek: hours.max(60).optional(), amountSought: S.money.optional(), currency: S.currency.optional() }).strict(),
  z.object({ action: z.literal("pass") }).strict(),
  z.object({ action: z.literal("later"), reviewOn: S.date }).strict(),
  z.object({ action: z.literal("blockers"), doItMyself: z.string().trim().max(500).nullable().optional(), blockedBy: z.string().trim().max(500).nullable().optional() }).strict(),
  z.object({ action: z.literal("book_time") }).strict(),
  z.object({ action: z.literal("transfer"), ownerId: S.id }).strict(),
  z.object({ action: z.literal("answer_transfer"), accept: z.boolean() }).strict(),
  z.object({ action: z.literal("request_approval") }).strict(),
  z.object({ action: z.literal("submitted"), proof: z.string().trim().min(1).max(1000) }).strict(),
  z.object({ action: z.literal("result"), won: z.boolean(), note: z.string().trim().max(2000).optional(), amountAwarded: S.money.optional(), currency: S.currency.optional() }).strict(),
]);

export const POST = secured({ permission: "fundraising.write", body }, async ({ user, body, params }) => {
  const id = S.id.parse(params.id);
  switch (body.action) {
    case "pursue": await pursue(db, user, id, body); break;
    case "pass": await pass(db, user, id); break;
    case "later": await decideLater(db, user, id, new Date(body.reviewOn)); break;
    case "blockers": await setBlockers(db, user, id, { doItMyself: body.doItMyself === "" ? null : body.doItMyself, blockedBy: body.blockedBy === "" ? null : body.blockedBy }); break;
    case "book_time": await bookWorkTime(db, user, id); break;
    case "transfer": await offerTransfer(db, user, id, body.ownerId); break;
    case "answer_transfer": await answerTransfer(db, user, id, body.accept); break;
    case "request_approval": await requestFundingApproval(db, user, id); break;
    case "submitted": await markSubmitted(db, user, id, body.proof); break;
    case "result": await recordResult(db, user, id, body); break;
  }
  return { id };
});
