import type { ReactNode } from "react";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function SalesLayout({ children }: { children: ReactNode }) {
  await requireUser("sales.read");
  return (
    <section>
      <SectionNav
        label="Sales sections"
        items={[
          { href: "/sales", label: "Overview", exact: true },
          { href: "/sales/pipeline", label: "Pipeline", also: "^/sales/opportunities" },
          { href: "/sales/proposals", label: "Proposals" },
          { href: "/sales/quotations", label: "Quotations" },
          { href: "/sales/playbooks", label: "Playbooks" },
          { href: "/sales/forecast", label: "Forecast & targets" },
        ]}
      />
      <PageHeader title="Sales" description="Move deals from first contact to signed work." />
      {children}
    </section>
  );
}
