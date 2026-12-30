import Link from "next/link";
import { notFound } from "next/navigation";
import { getInboxEmail } from "@services/email-inbox";
import { databaseReady } from "@services/readiness";
import { hasPermission } from "@services/rbac";
import * as S from "@services/schemas";
import { ActionButton } from "@/components/action-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { PRIORITY, when } from "../labels";
import { NewEmail } from "../new-email";
import { AddLead, SortEmail } from "./email-forms";

export default async function EmailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("email.read");
  const id = S.id.safeParse((await params).id);
  const email = id.success ? await getInboxEmail(db, id.data).catch(() => null) : null;
  if (!email) notFound();
  const write = hasPermission(user, "email.write");
  const applications = write && await databaseReady(db, "fundraising")
    ? await db.fundingOpportunity.findMany({ where: { status: { not: "PASSED" } }, orderBy: { updatedAt: "desc" }, take: 200, select: { id: true, name: true } }) : [];
  const url = `/api/v1/emails/${email.id}`;
  const draft = email.drafts.find((item) => item.status !== "SENT");
  const sent = email.drafts.find((item) => item.status === "SENT");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/email" className="text-sm text-muted-foreground underline">Inbox</Link>
          <h1 className="text-2xl font-semibold break-words">{email.subject}</h1>
          <p className="text-sm break-words text-muted-foreground">{email.fromName ? `${email.fromName}, ` : ""}{email.fromAddress}. {when(email.receivedAt)}</p>
          {email.replyTo !== email.fromAddress && <p className="text-sm font-medium break-words">Replies go to a different address: {email.replyTo}</p>}
        </div>
        <Badge variant="outline">{PRIORITY[email.priority].title}</Badge>
      </div>

      {write && (
        <div className="flex flex-wrap items-center gap-2">
          {draft ? <Button asChild><Link href={`/email/drafts/${draft.id}`}>Read the draft reply</Link></Button> : <NewEmail inReplyToId={email.id} label={sent ? "Write another reply" : "Write a reply"} />}
          <ActionButton url={url} method="PATCH" body={{ handled: !email.handledAt }} label={email.handledAt ? "Put back in the inbox" : "Mark as done"} />
          <SortEmail id={email.id} priority={email.priority} opportunityId={email.opportunityId} applications={applications.map((item) => ({ value: item.id, label: item.name }))} />
          {!email.leadId && hasPermission(user, "crm.write") && <AddLead id={email.id} name={email.fromName ?? email.fromAddress} />}
        </div>
      )}

      {(email.summary || email.opportunity || email.lead || email.handledAt || sent) && (
        <div className="space-y-1.5 rounded-[18px] border bg-card p-5 text-sm">
          {email.summary && <p><span className="font-semibold">In short:</span> {email.summary}</p>}
          {email.opportunity && <p><span className="font-semibold">Application:</span> <Link href={`/fundraising/${email.opportunity.id}`} className="underline underline-offset-2">{email.opportunity.name}</Link>. If this is a result, record it there.</p>}
          {email.lead && <p><span className="font-semibold">Lead:</span> <Link href={`/crm/leads?q=${encodeURIComponent(email.lead.name)}`} className="underline underline-offset-2">{email.lead.name}</Link></p>}
          {sent && <p><span className="font-semibold">Answered:</span> <Link href={`/email/drafts/${sent.id}`} className="underline underline-offset-2">{sent.sentAt ? when(sent.sentAt) : "sent"}</Link></p>}
          {email.handledAt && <p><span className="font-semibold">Done:</span> {when(email.handledAt)}{email.handledBy ? ` by ${email.handledBy.name ?? email.handledBy.email}` : ""}</p>}
        </div>
      )}
      {email.private && <p className="rounded-lg bg-waiting px-4 py-2 text-sm text-waiting-foreground">This may hold HR, bank or sign-in details, so the AI has not seen it.</p>}

      <article className="rounded-[18px] border bg-card p-5">
        <p className="text-sm break-words whitespace-pre-wrap" data-testid="email-text">{email.text || "This email has no text."}</p>
        {email.files.length > 0 && (
          <div className="mt-5 border-t pt-4 text-sm">
            <h2 className="font-semibold">Attached files</h2>
            <ul className="mt-1 list-disc pl-5">{email.files.map((file, index) => <li key={index} className="break-words">{file}</li>)}</ul>
            <p className="mt-2 text-xs text-muted-foreground">Open them in your mailbox. Notify OS does not download files from strangers.</p>
          </div>
        )}
      </article>
    </div>
  );
}
