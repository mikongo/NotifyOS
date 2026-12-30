import { mailAddress } from "@services/email";
import { inboxStatus } from "@services/email-inbox";
import { emailTemplate, previewEmail } from "@services/email-template";
import { refreshConfig } from "@services/integration-config";
import { hasPermission } from "@services/rbac";
import { ActionButton } from "@/components/action-button";
import { PageHeader } from "@/components/forms";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { EmailFrame } from "../email-frame";
import { TemplateForm } from "./template-form";

export default async function EmailSettingsPage() {
  const user = await requireUser("email.read");
  await refreshConfig(db);
  const [template, status, me] = await Promise.all([emailTemplate(db), inboxStatus(db), db.user.findUnique({ where: { id: user.id }, select: { name: true } })]);
  const manage = hasPermission(user, "integrations.manage");
  return (
    <>
      <PageHeader title="Template" description="How every email from Notify OS looks, and whether new email is read." />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-[18px] border bg-card p-5">
        <div className="max-w-2xl">
          <h2 className="font-semibold">Read the mailbox: {status.on ? "on" : "off"}</h2>
          <p className="text-sm text-muted-foreground">
            {status.configured ? `Copies new email from ${mailAddress() ?? "your mailbox"} here and sorts it. The first time, it looks back 14 days. The AI provider reads each email to sort it, except ones that look like HR, bank or sign-in details.`
              : "Add the email server, username and password in Admin → Integrations first."}
          </p>
        </div>
        {manage && status.ready && (status.on || status.configured) && <ActionButton url="/api/v1/emails/reading" method="PUT" body={{ on: !status.on }} label={status.on ? "Turn off" : "Turn on"} variant={status.on ? "outline" : "default"} />}
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {hasPermission(user, "email.send") && <TemplateForm signOff={template.signOff} details={template.details} picture={template.picture} hasOwn={template.own !== null} />}
        <EmailFrame html={previewEmail({ paragraphs: ["Dear Amina,", "This is how your emails will look. Your message goes here, and everything below it is added for you."], sender: me?.name }, template)} />
      </div>
    </>
  );
}
