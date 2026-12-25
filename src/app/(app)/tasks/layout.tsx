import type { ReactNode } from "react";
import { PageHeader } from "@/components/forms";
import { SectionNav } from "@/components/section-nav";
import { requireUser } from "@/lib/server/session";

export default async function TasksLayout({ children }: { children: ReactNode }) {
  await requireUser("tasks.read");
  return (
    <section>
      <SectionNav label="Task sections" items={[{ href: "/tasks", label: "Overview", exact: true }, { href: "/tasks/my", label: "My tasks" }, { href: "/tasks/all", label: "All tasks" }, { href: "/tasks/calendar", label: "Calendar" }]} />
      <PageHeader title="Tasks & Calendar" description="Your work and schedule in one place." />
      {children}
    </section>
  );
}
