import Link from "next/link";
import { notFound } from "next/navigation";
import { applicationEmails } from "@services/email-inbox";
import { draftDocuments, getFunding, listFundingOwners, OPEN_STATUSES } from "@services/fundraising";
import { formatMoney } from "@services/money";
import { hasPermission } from "@services/rbac";
import * as S from "@services/schemas";
import { ActionButton } from "@/components/action-button";
import { AskButton } from "@/components/agents/ask-button";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { Blockers, DecideLater, HandOver, Pursue, RecordResult, RecordSubmission } from "../_components/forms";
import { label } from "../_components/labels";

const TASKS = [
  ["opportunity-analyst", "Break this down and check our eligibility"],
  ["winning-strategist", "Write the winning formula"],
  ["application-writer", "Draft the application"],
  ["winning-strategist", "Review the newest draft as a strict judge"],
  ["applications-coordinator", "Estimate the work and set the dates"],
] as const;

export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("fundraising.read");
  const id = S.id.safeParse((await params).id);
  if (!id.success) notFound();
  const item = await getFunding(db, id.data).catch(() => null);
  if (!item) notFound();
  const write = hasPermission(user, "fundraising.write");
  const owners = write ? (await listFundingOwners(db)).map((o) => ({ value: o.id, label: o.name ?? o.email })) : [];
  const actions = `/api/v1/funding/${item.id}/actions`;
  const draft = item.drafts[0];
  const used = draft ? await draftDocuments(db, user, draft.documentIds) : [];
  const emails = await applicationEmails(db, item.id);
  const workable = item.status !== "NEW" && item.status !== "SUBMITTED" && OPEN_STATUSES.includes(item.status);
  const facts: [string, string][] = [
    ["Organiser", item.organiser], ["Kind", label(item.kind)],
    ["Amount sought", item.amountSought && item.currency ? formatMoney(item.amountSought.toFixed(2), item.currency) : ""], ["Amount awarded", item.amountAwarded && item.currency ? formatMoney(item.amountAwarded.toFixed(2), item.currency) : ""], ["Closes", formatDate(item.deadline)], ["Deadline checked", formatDate(item.deadlineCheckedOn)],
    ["Internal deadline", formatDate(item.internalDeadline)], ["Start by", formatDate(item.startBy)], ["Eligibility", label(item.eligibility)],
    ["Fit", item.alignmentScore === null ? "" : `${item.alignmentScore} out of 100`], ["Ready?", label(item.readiness)], ["Owner", item.owner?.name ?? item.owner?.email ?? ""],
    ["Region", item.region ?? ""], ["Place", item.place ?? ""], ["Benefits", item.benefits ?? ""], ["Cost", item.cost ?? ""], ["Matches", item.matches ?? ""], ["Ask again on", formatDate(item.reviewOn)],
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/fundraising/opportunities" className="text-sm text-muted-foreground underline">All opportunities</Link>
          <h1 className="text-2xl font-semibold">{item.name}</h1>
          <a href={item.officialLink} target="_blank" rel="noreferrer noopener" className="text-sm break-all text-link underline">{item.officialLink}</a>
        </div>
        <Badge variant="outline">{label(item.status)}</Badge>
      </div>

      {write && (
        <div className="flex flex-wrap items-start gap-2">
          {(item.status === "NEW" || item.status === "PASSED") && item.eligibility !== "NOT_ELIGIBLE" && <Pursue id={item.id} owners={owners} me={user.id} amount={item.amountSought?.toFixed(2)} currency={item.currency} />}
          {item.status === "NEW" && <DecideLater id={item.id} />}
          {workable && <ActionButton url={actions} body={{ action: "book_time" }} label="Book work time" confirm="Add work blocks to the owner's calendar? Blocks booked before are replaced." />}
          {workable && <Blockers id={item.id} doItMyself={item.doItMyself} blockedBy={item.blockedBy} />}
          {(item.status === "NEW" || workable) && <ActionButton url={actions} body={{ action: "pass" }} label={item.status === "NEW" ? "Pass" : "Drop"} confirm="Stop working on this opportunity?" />}
          {workable && draft?.verdict && draft.verdict !== "NOT_READY" && item.status !== "WAITING_APPROVAL" && item.status !== "APPROVED" && <ActionButton url={actions} body={{ action: "request_approval" }} label={`Ask the owner to approve version ${draft.version}`} variant="default" />}
          {item.status === "APPROVED" && item.ownerId === user.id && <RecordSubmission id={item.id} />}
          {item.status === "SUBMITTED" && <RecordResult id={item.id} currency={item.currency} />}
          {workable && <HandOver id={item.id} owners={owners} />}
          {item.transferToId === user.id && (
            <>
              <ActionButton url={actions} body={{ action: "answer_transfer", accept: true }} label="Accept hand-over" variant="default" />
              <ActionButton url={actions} body={{ action: "answer_transfer", accept: false }} label="Decline" />
            </>
          )}
        </div>
      )}
      {item.status === "WAITING_APPROVAL" && <p className="rounded-lg bg-waiting px-4 py-2 text-sm text-waiting-foreground">Waiting for the owner to approve version {draft?.version}. {hasPermission(user, "approvals.decide") && <Link href="/approvals" className="underline">Open Approvals</Link>}</p>}

      {item.blockedBy && <p className="rounded-lg bg-waiting px-4 py-2 text-sm text-waiting-foreground">Waiting on: {item.blockedBy}</p>}
      {item.doItMyself && <p className="rounded-lg border bg-card px-4 py-2 text-sm">Only the owner can: {item.doItMyself}</p>}

      <dl className="grid gap-x-6 gap-y-3 rounded-[18px] border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
        {facts.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt className="text-xs text-muted-foreground">{name}</dt><dd className="text-sm">{value}</dd></div>)}
        {item.submissionProof && <div className="sm:col-span-full"><dt className="text-xs text-muted-foreground">Sent {formatDate(item.submittedAt)}, proof</dt><dd className="text-sm whitespace-pre-wrap">{item.submissionProof}</dd></div>}
        {item.resultNote && <div className="sm:col-span-full"><dt className="text-xs text-muted-foreground">Feedback</dt><dd className="text-sm whitespace-pre-wrap">{item.resultNote}</dd></div>}
      </dl>

      {hasPermission(user, "agents.use") && (
        <div className="flex flex-wrap gap-2">
          {TASKS.map(([agent, task]) => <AskButton key={task} agentKey={agent} message={`${task} for "${item.name}" (opportunity id ${item.id}).`}>{task}</AskButton>)}
        </div>
      )}

      {emails.length > 0 && (
        <section className="rounded-[18px] border bg-card p-5">
          <h2 className="mb-2 text-sm font-semibold">Emails about this</h2>
          <ul className="space-y-3 text-sm">
            {emails.map((email) => (
              <li key={email.id} className="break-words">
                {hasPermission(user, "email.read") ? <Link href={`/email/${email.id}`} className="font-medium underline underline-offset-2">{email.subject}</Link> : <span className="font-medium">{email.subject}</span>}
                <span className="block text-xs text-muted-foreground">{email.fromName ?? email.fromAddress}, {formatDate(email.receivedAt)}</span>
                {email.summary}
              </li>
            ))}
          </ul>
          {item.status === "SUBMITTED" && <p className="mt-3 text-xs text-muted-foreground">If this is the result, check the email itself, then press Record the result above.</p>}
        </section>
      )}

      <Text title="Breakdown" body={item.breakdown} empty="The Opportunity Analyst has not broken this down yet." />
      <Text title="Winning formula" body={item.formula} empty="Written after someone chooses to pursue it." />
      {used.length > 0 && (
        <section className="rounded-[18px] border bg-card p-5">
          <h2 className="mb-2 text-sm font-semibold">Documents used in version {draft!.version}</h2>
          <ul className="space-y-1 text-sm">
            {used.map((d) => (
              <li key={d.id}><Link href={`/documents/${d.id}`} className="underline underline-offset-2">{d.title}</Link>, updated {formatDate(d.currentVersion?.createdAt ?? null)}
                {d.currentVersion && d.currentVersion.createdAt > draft!.createdAt && <span className="font-semibold text-destructive"> (changed since this draft)</span>}</li>
            ))}
          </ul>
        </section>
      )}
      {item.drafts.length === 0 && <Text title="Drafts" body={null} empty="No draft yet." />}
      {item.drafts.map((d, index) => (
        <details key={d.id} open={index === 0} className="rounded-[18px] border bg-card p-5">
          <summary className="cursor-pointer text-sm font-semibold">Draft version {d.version}{d.verdict ? `: ${label(d.verdict)}` : ""}</summary>
          <p className="mt-3 text-sm break-words whitespace-pre-wrap">{d.text}</p>
          {d.review && <div className="mt-4 rounded-lg bg-muted p-3"><h3 className="text-sm font-semibold">Review</h3><p className="text-sm break-words whitespace-pre-wrap">{d.review}</p></div>}
        </details>
      ))}
    </div>
  );
}

function Text({ title, body, empty }: { title: string; body: string | null; empty: string }) {
  return (
    <section className="rounded-[18px] border bg-card p-5">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      <p className={body ? "text-sm break-words whitespace-pre-wrap" : "text-sm text-muted-foreground"}>{body ?? empty}</p>
    </section>
  );
}
