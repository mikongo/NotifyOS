import type { ReactNode } from "react";
import { hasPermission } from "@services/rbac";
import { TeamPanel } from "@/components/agents/team-panel";
import { SectionNav } from "@/components/section-nav";
import { DatabaseNotice } from "@/components/database-notice";
import { requireUser } from "@/lib/server/session";
import { FUNDRAISING_AGENTS } from "./_components/team";

export default async function FundraisingLayout({ children }: { children: ReactNode }) {
  const user = await requireUser("fundraising.read");
  return (
    <section>
      <SectionNav label="Fundraising sections" items={[{ href: "/fundraising", label: "Overview", exact: true }, { href: "/fundraising/opportunities", label: "Opportunities", also: "^/fundraising/[0-9a-f-]{36}$" }, { href: "/fundraising/agents", label: "Agents" }, { href: "/fundraising/about", label: "Facts and proof" }]} />
      <DatabaseNotice feature="fundraising" />
      {children}
      {hasPermission(user, "agents.use") && (
        <TeamPanel storageKey="notify.fundraising.sekani" description="Your fundraising agents" initial="opportunity-analyst" roster={FUNDRAISING_AGENTS.map((a) => ({ key: a.key, name: a.name, description: a.does }))} />
      )}
    </section>
  );
}
