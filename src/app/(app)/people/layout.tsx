import type { ReactNode } from "react";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function PeopleLayout({ children }: { children: ReactNode }) {
  await requireUser("hr.read");
  return (
    <section>
      <SectionNav label="People sections" items={[{ href: "/people", label: "Overview", exact: true }, { href: "/people/employees", label: "Employees" }, { href: "/people/leave", label: "Leave" }, { href: "/people/assets", label: "Assets" }]} />
      <PageHeader title="People" description="Restricted HR records. Never available to AI agents." />
      {children}
    </section>
  );
}
