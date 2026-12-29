import Link from "next/link";
import { notFound } from "next/navigation";
import { latestSubmission, visibleAttachments } from "@services/content-approval";
import { marketingFolderUrl } from "@services/marketing-team";
import * as S from "@services/schemas";
import { Badge } from "@/components/ui/badge";
import { formatDate, titleCase } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { PostReview } from "../../_components/post-review";

/** One post as it will look: its text, images and links to videos kept elsewhere. */
export default async function ContentItemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("marketing.read");
  const id = S.id.safeParse((await params).id);
  const item = id.success ? await db.contentItem.findUnique({ where: { id: id.data }, include: { campaign: { select: { name: true } } } }) : null;
  if (!item) notFound();
  const sent = await latestSubmission(db, item.id);
  const [attachments, folderUrl] = sent ? await Promise.all([visibleAttachments(db, user, sent.copy.attachments), marketingFolderUrl(db)]) : [[], null];
  return (
    <div className="space-y-4">
      <Link href="/marketing/content" className="text-sm underline">Back to the calendar</Link>
      <article className="space-y-3 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-lg font-semibold break-words">{item.title}</h1>
          <Badge variant="outline">{titleCase(item.status)}</Badge>
        </div>
        {sent ? (
          <>
            <p className="text-sm text-muted-foreground">Last sent for approval on {formatDate(sent.sentAt)}: {titleCase(sent.status)}</p>
            {sent.note && <p className="text-sm break-words">Reviewer&apos;s note: {sent.note}</p>}
            <PostReview viewing copy={sent.copy} attachments={attachments} folderUrl={folderUrl} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {[item.channel, item.publishDate && formatDate(item.publishDate), item.campaign?.name].filter(Boolean).join(", ")}
            <span className="mt-2 block">This post has no text yet. Its text, images and video links appear here once it is sent for approval.</span>
          </p>
        )}
      </article>
    </div>
  );
}
