import type { ReactNode } from "react";
import { DatabaseNotice } from "@/components/database-notice";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function EmailLayout({ children }: { children: ReactNode }) {
  await requireUser("email.read");
  return (
    <section>
      <SectionNav label="Email sections" items={[{ href: "/email", label: "Inbox", exact: true, also: "^/email/[0-9a-f-]{36}$" }, { href: "/email/drafts", label: "To approve" }, { href: "/email/sent", label: "Sent" }, { href: "/email/settings", label: "Template" }]} />
      <DatabaseNotice feature="email" />
      {children}
    </section>
  );
}
