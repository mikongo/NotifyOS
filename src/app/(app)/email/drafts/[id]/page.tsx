import Link from "next/link";
import { notFound } from "next/navigation";
import { attachable, attachmentsOf, draftPreview, getDraft } from "@services/email-drafts";
import { emailConfigured } from "@services/email";
import { refreshConfig } from "@services/integration-config";
import { hasPermission } from "@services/rbac";
import * as S from "@services/schemas";
import { ActionButton } from "@/components/action-button";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { when } from "../../labels";
import { EmailFrame } from "../../email-frame";
import { DraftEditor } from "./draft-editor";

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("email.read");
  const id = S.id.safeParse((await params).id);
  const draft = id.success ? await getDraft(db, id.data).catch(() => null) : null;
  if (!draft) notFound();
  await refreshConfig(db);
  const files = attachmentsOf(draft);
  const settle = `/api/v1/email-drafts/${draft.id}/settle`;
  const maySend = hasPermission(user, "email.send");
  return (
    <div className="space-y-5">
      <div>
        <Link href={draft.status === "SENT" ? "/email/sent" : "/email/drafts"} className="text-sm text-muted-foreground underline">{draft.status === "SENT" ? "Sent" : "To approve"}</Link>
        <h1 className="text-2xl font-semibold break-words">{draft.subject || "New email"}</h1>
        {draft.inReplyTo && <p className="text-sm break-words text-muted-foreground">Reply to <Link href={`/email/${draft.inReplyTo.id}`} className="underline underline-offset-2">{draft.inReplyTo.fromName ?? draft.inReplyTo.fromAddress}</Link></p>}
      </div>
      {draft.problem && <p role="alert" className="rounded-lg bg-waiting px-4 py-2 text-sm text-waiting-foreground">{draft.problem}</p>}
      {draft.status === "UNCERTAIN" && maySend && (
        <div className="flex flex-wrap items-center gap-2 rounded-[18px] border bg-card p-5 text-sm">
          <p className="w-full">Look in the Sent folder of your mailbox, or ask the person, then say what happened.</p>
          <ActionButton url={settle} body={{ sent: true }} label="It was sent" />
          <ActionButton url={settle} body={{ sent: false }} label="It was not sent" confirm="Only choose this if you are sure. Sending again could reach them twice." />
        </div>
      )}
      {draft.status === "DRAFT" && hasPermission(user, "email.write")
        ? <DraftEditor draft={{ id: draft.id, version: draft.version, to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body, attachments: files, byAgent: draft.byAgent }} choices={await attachable(db, user)} maySend={maySend} ready={emailConfigured()} mayUpload={hasPermission(user, "documents.write")} />
        : (
          <>
            <dl className="grid gap-3 rounded-[18px] border bg-card p-5 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-muted-foreground">To</dt><dd className="break-words">{[...draft.to, ...draft.cc].join(", ")}</dd></div>
              {draft.sentAt && <div><dt className="text-xs text-muted-foreground">Approved and sent</dt><dd>{when(draft.sentAt)} by {draft.sentBy?.name ?? draft.sentBy?.email ?? "someone who has left"}</dd></div>}
              {files.length > 0 && <div className="sm:col-span-full"><dt className="text-xs text-muted-foreground">Attached</dt><dd className="break-words">{files.map((file) => file.name).join(", ")}</dd></div>}
            </dl>
            <EmailFrame html={(await draftPreview(db, user, draft.id)).html} />
          </>
        )}
    </div>
  );
}
