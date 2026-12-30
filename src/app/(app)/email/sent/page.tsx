import { listDrafts } from "@services/email-drafts";
import { PageHeader } from "@/components/forms";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { DraftList } from "../draft-list";

export default async function SentPage() {
  await requireUser("email.read");
  return (
    <>
      <PageHeader title="Sent" description="Emails sent from Notify OS. What you send from your phone or webmail is not listed." />
      <DraftList items={await listDrafts(db, true)} empty="Nothing has been sent from here yet." />
    </>
  );
}
