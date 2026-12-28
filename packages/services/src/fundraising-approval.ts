import type { Prisma } from "@prisma/client";
import { conflict, forbidden } from "./errors";
import type { AuthUser } from "./rbac";

export const FUNDING_SUBMIT = "funding.submit";

/** The owner's yes or no, for one version. A newer draft means the question has to be asked again. */
export async function applyFundingDecision(tx: Prisma.TransactionClient, id: string, approved: boolean, actor: AuthUser, payload: Prisma.JsonValue) {
  const opportunity = await tx.fundingOpportunity.findUnique({ where: { id }, include: { drafts: { orderBy: { version: "desc" }, take: 1, select: { version: true, documentIds: true, createdAt: true } } } });
  if (!opportunity || opportunity.status !== "WAITING_APPROVAL") throw conflict("This application is no longer waiting for approval");
  if (opportunity.ownerId !== actor.id) throw forbidden("Only the application's owner can decide this");
  if (approved && opportunity.drafts[0]?.version !== (payload as { version: number }).version) throw conflict("The draft has changed. Ask for approval of the new version");
  const latest = opportunity.drafts[0];
  if (approved && latest?.documentIds.length && await tx.documentVersion.count({ where: { documentId: { in: latest.documentIds }, createdAt: { gt: latest.createdAt } } })) throw conflict("A document used in this draft has changed. Reject it and ask for a new draft");
  await tx.fundingOpportunity.update({ where: { id }, data: { status: approved ? "APPROVED" : "PREPARING" } });
}
