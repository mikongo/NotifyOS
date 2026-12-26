import type { PrismaClient } from "@prisma/client";
import { runAgent } from "./agent-runner";
import { CONTENT_PUBLISH } from "./content-approval";
import { notFound } from "./errors";
import type { ResponsesClient } from "./openai";
import type { AuthUser } from "./rbac";
import { MARKETING_AGENTS_EMAIL } from "./service-accounts";

export const CHANGES_PREFIX = "Changes requested:";

/**
 * Has the Content Creator act on "Changes requested" and send the post back. It runs as the person who asked for the
 * changes, so their own permissions apply. Posts written by people are left for people.
 */
export async function reviseContent(db: PrismaClient, user: AuthUser, contentId: string, client?: ResponsesClient) {
  const [item, last] = await Promise.all([
    db.contentItem.findUnique({ where: { id: contentId }, select: { id: true, status: true } }),
    db.approvalRequest.findFirst({
      where: { action: CONTENT_PUBLISH, entityId: contentId }, orderBy: { createdAt: "desc" },
      select: { status: true, decisionNote: true, requester: { select: { email: true } } },
    }),
  ]);
  if (!item) throw notFound("Content not found");
  if (item.status !== "DRAFT" || last?.status !== "REJECTED" || !last.decisionNote?.startsWith(CHANGES_PREFIX) || last.requester.email !== MARKETING_AGENTS_EMAIL) {
    return { applicable: false as const };
  }

  const run = await runAgent(db, user, {
    agentKey: "content-creator",
    message: `Changes were requested on the post with contentId ${contentId}. Read it with read_post_draft, apply the reviewer's note to the text or details, keep its attachments and files, and send it for approval again. If the note asks for something you cannot do, such as changing an image, say so.`,
  }, client);
  // What counts is whether a new request is waiting, not what the reply says.
  const resubmitted = (await db.approvalRequest.count({ where: { action: CONTENT_PUBLISH, entityId: contentId, status: "PENDING" } })) > 0;
  return { applicable: true as const, resubmitted, reply: run.output ?? "" };
}
