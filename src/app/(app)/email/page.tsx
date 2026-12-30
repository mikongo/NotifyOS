import Link from "next/link";
import { inboxStatus, listInbox, PRIORITIES } from "@services/email-inbox";
import { refreshConfig } from "@services/integration-config";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/forms";
import { SearchForm } from "@/components/list-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { NewEmail } from "./new-email";
import { PRIORITY, TOPIC, when } from "./labels";

const DOT = { URGENT: "bg-destructive", NEEDS_REPLY: "bg-waiting", UNSORTED: "bg-muted-foreground", INFO: "bg-primary", IGNORE: "bg-border" } as const;

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ q?: string; done?: string }> }) {
  const user = await requireUser("email.read");
  const params = await searchParams;
  const q = params.q?.trim().slice(0, 100) || undefined;
  const done = params.done === "1";
  await refreshConfig(db);
  const [status, emails] = await Promise.all([inboxStatus(db), listInbox(db, { q, handled: done })]);
  const groups = PRIORITIES.map((priority) => ({ priority, items: emails.filter((email) => email.priority === priority) })).filter((group) => group.items.length > 0);
  return (
    <>
      <PageHeader title="Email" description={status.on ? `${status.checkedAt ? `Last checked ${when(new Date(status.checkedAt))}.` : "Not checked yet."} Your mailbox itself is never changed.` : "Reading the mailbox is off."}>
        <div className="flex flex-wrap gap-2">
          {status.on && <ActionButton url="/api/v1/emails/check" label="Check now" />}
          {hasPermission(user, "email.write") && status.ready && <NewEmail />}
        </div>
      </PageHeader>
      {status.problem && <p role="alert" className="mb-4 rounded-lg bg-waiting px-4 py-2 text-sm text-waiting-foreground">The last check did not work: {status.problem}</p>}
      {!status.on && (
        <p className="mb-4 rounded-[18px] border bg-card p-5 text-sm">
          New email is not being read. {hasPermission(user, "integrations.manage") ? <Link href="/email/settings" className="underline underline-offset-2">Turn it on under Template</Link> : "A Super Admin can turn it on."}
        </p>
      )}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <SearchForm q={q} placeholder="Search emails" />
        <div className="flex gap-1.5">
          <Button size="sm" variant={done ? "outline" : "default"} asChild><Link href="/email">To deal with</Link></Button>
          <Button size="sm" variant={done ? "default" : "outline"} asChild><Link href="/email?done=1">Done</Link></Button>
        </div>
      </div>
      {groups.length === 0 && <p className="rounded-[18px] border bg-card p-8 text-center text-sm text-muted-foreground">{q ? "No emails match that search." : done ? "Nothing has been dealt with yet." : "Nothing is waiting."}</p>}
      <div className="space-y-6">
        {groups.map(({ priority, items }) => (
          <section key={priority} aria-labelledby={`group-${priority}`} data-testid={`emails-${priority}`}>
            <h2 id={`group-${priority}`} className="flex items-center gap-2 font-semibold"><span aria-hidden className={`size-2.5 rounded-full ${DOT[priority]}`} />{PRIORITY[priority].title} <span className="text-sm font-normal text-muted-foreground">{items.length}</span></h2>
            <p className="mb-2 text-xs text-muted-foreground">{PRIORITY[priority].hint}</p>
            <ul className="divide-y overflow-hidden rounded-[18px] border bg-card">
              {items.map((email) => (
                <li key={email.id}>
                  <Link href={`/email/${email.id}`} className="block px-5 py-3.5 transition-colors outline-none hover:bg-muted focus-visible:bg-muted">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <span className="min-w-0 font-medium break-words">{email.fromName ?? email.fromAddress}</span>
                      <time dateTime={email.receivedAt.toISOString()} className="text-xs text-muted-foreground">{when(email.receivedAt)}</time>
                    </span>
                    <span className="block text-sm break-words">{email.subject}</span>
                    <span className="block text-sm break-words text-muted-foreground">{email.summary ?? (email.private ? "May hold private details, so the AI has not seen it." : "Not sorted yet.")}</span>
                    <span className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
                      {email.opportunity ? <Badge variant="outline">{email.opportunity.name}</Badge> : email.topic !== "OTHER" && <Badge variant="outline">{TOPIC[email.topic]}</Badge>}
                      {email.drafts.length > 0 && <Badge>Reply ready to approve</Badge>}
                      {email.files.length > 0 && <Badge variant="outline">{email.files.length === 1 ? "1 file" : `${email.files.length} files`}</Badge>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
