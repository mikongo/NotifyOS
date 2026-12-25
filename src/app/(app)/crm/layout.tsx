import type { ReactNode } from "react";
import { hasPermission } from "@services/rbac";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function CrmLayout({ children }: { children: ReactNode }) {
  const user = await requireUser("crm.read");
  return (
    <section>
      <SectionNav
        label="CRM sections"
        items={[
          { href: "/crm", label: "Overview", exact: true },
          { href: "/crm/organisations", label: "Organisations" },
          { href: "/crm/contacts", label: "Contacts" },
          { href: "/crm/leads", label: "Leads" },
          { href: "/crm/activities", label: "Activities" },
          { href: "/crm/duplicates", label: "Duplicates" },
          ...(hasPermission(user, "sales.read") ? [{ href: "/sales/pipeline", label: "Pipeline" }] : []),
        ]}
      />
      <PageHeader title="CRM" description="Organisations, contacts, leads and activities." />
      {children}
    </section>
  );
}
