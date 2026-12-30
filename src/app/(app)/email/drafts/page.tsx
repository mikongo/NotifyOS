import { listDrafts } from "@services/email-drafts";
import { PageHeader } from "@/components/forms";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { DraftList } from "../draft-list";

const RANK = { URGENT: 0, NEEDS_REPLY: 1, UNSORTED: 2, INFO: 2, IGNORE: 3 } as const;

export default async function DraftsPage() {
  await requireUser("email.read");
  const drafts = await listDrafts(db, false);
  const rank = (item: (typeof drafts)[number]) => (item.inReplyTo ? RANK[item.inReplyTo.priority] : 2);
  return (
    <>
      <PageHeader title="To approve" description="Nothing here has been sent. Each email goes only when someone approves it." />
      <DraftList items={[...drafts].sort((a, b) => rank(a) - rank(b))} empty="No emails are waiting for approval." />
    </>
  );
}
