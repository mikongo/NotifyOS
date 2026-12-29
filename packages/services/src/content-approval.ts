import type { Prisma, PrismaClient } from "@prisma/client";
import type { Db } from "./audit";
import { documentAccessFilter } from "./documents";
import { conflict } from "./errors";
import { hasPermission, type AuthUser } from "./rbac";

/**
 * A content.publish request holds an exact copy of what was asked for. Everything that reads or compares that copy is
 * here, so the approval handler, the calendar and the review screen agree on what "unchanged" means.
 */
export const CONTENT_PUBLISH = "content.publish";

export type ContentCopy = {
  title: string;
  text: string;
  channel: string | null;
  publishDate: string | null;
  campaignId: string | null;
  campaignName: string | null;
  attachments: { documentId: string; versionId: string }[];
  /** Large files kept outside Notify OS, to be uploaded and posted by hand. Only their names are recorded. */
  files: string[];
  /** Set when the item changed after approval, so the approval no longer counts even if the change is undone. */
  voidedAt?: string;
};

export const copyOf = (payload: Prisma.JsonValue) => payload as unknown as ContentCopy;

type Item = { title: string; channel: string | null; publishDate: Date | null; campaignId: string | null };

export function matchesCopy(item: Item, copy: ContentCopy) {
  return item.title === copy.title && item.channel === copy.channel && (item.publishDate?.toISOString() ?? null) === copy.publishDate && item.campaignId === copy.campaignId;
}

/** Holds the item still while a request is made, decided or edited. */
export async function lockContent(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "ContentItem" WHERE "id" = ${id}::uuid FOR UPDATE`;
}

/** The attached documents this person may open. One they may not open is simply absent. */
export async function visibleAttachments(db: Db, user: AuthUser, attachments: ContentCopy["attachments"]) {
  if (attachments.length === 0 || !hasPermission(user, "documents.read")) return [];
  const documents = await db.document.findMany({
    where: { ...documentAccessFilter(user), id: { in: attachments.map((a) => a.documentId) } },
    select: { id: true, title: true, currentVersionId: true, versions: { select: { id: true, version: true, filename: true } } },
  });
  return attachments.flatMap(({ documentId, versionId }) => {
    const document = documents.find((d) => d.id === documentId);
    const version = document?.versions.find((v) => v.id === versionId);
    return document && version ? [{ documentId, versionId, title: document.title, filename: version.filename, version: version.version, current: document.currentVersionId === versionId }] : [];
  });
}

/** Refuses approval unless the item and every attachment are still what the request copied. */
export async function assertStillAsRequested(tx: Prisma.TransactionClient, itemId: string, copy: ContentCopy, decider: AuthUser) {
  await lockContent(tx, itemId);
  const item = await tx.contentItem.findUnique({ where: { id: itemId } });
  if (!item) throw conflict("This content item no longer exists");
  if (item.status !== "DRAFT" || !matchesCopy(item, copy)) throw conflict("This item has changed since approval was asked for. Reject it and ask again.");
  const seen = await visibleAttachments(tx, decider, copy.attachments);
  if (seen.length !== copy.attachments.length) throw conflict("You cannot open every attachment, so you cannot approve this");
  if (seen.some((a) => !a.current)) throw conflict("An attachment has changed since approval was asked for. Reject it and ask again.");
}

/** The text, images and files last sent for approval, whatever was decided. A draft that was never sent has none. */
export async function latestSubmission(db: PrismaClient, itemId: string) {
  const request = await db.approvalRequest.findFirst({
    where: { action: CONTENT_PUBLISH, entityId: itemId }, orderBy: { createdAt: "desc" },
    select: { status: true, createdAt: true, decisionNote: true, payload: true },
  });
  return request && { status: request.status, sentAt: request.createdAt, note: request.decisionNote, copy: copyOf(request.payload) };
}

export type ContentApprovalState = { waiting: true } | { waiting: false; approvedBy: string; approvedAt: Date };

/** Which items are waiting, and which have an approval that still describes them. Never worked out from status alone. */
export async function contentApprovalStates(db: PrismaClient, items: (Item & { id: string })[]) {
  const requests = await db.approvalRequest.findMany({
    where: { action: CONTENT_PUBLISH, entityId: { in: items.map((i) => i.id) }, status: { in: ["PENDING", "APPROVED"] } },
    orderBy: { createdAt: "asc" },
    select: { entityId: true, status: true, payload: true, decidedAt: true, decider: { select: { name: true, email: true } } },
  });
  const states: Record<string, ContentApprovalState> = {};
  for (const request of requests) {
    const item = items.find((i) => i.id === request.entityId)!;
    const copy = copyOf(request.payload);
    if (request.status === "PENDING") states[item.id] = { waiting: true };
    else if (!copy.voidedAt && matchesCopy(item, copy) && request.decider && request.decidedAt) {
      states[item.id] = { waiting: false, approvedBy: request.decider.name ?? request.decider.email, approvedAt: request.decidedAt };
    }
  }
  return states;
}
