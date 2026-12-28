import type { ReactNode } from "react";
import { listApprovals } from "@services/approvals";
import { listCampaigns } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { SectionNav } from "@/components/section-nav";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { SekaniPanel } from "./_components/sekani-panel";
import { currentCampaign, isMarketingApproval } from "./_data/summary";

export default async function MarketingLayout({ children }: { children: ReactNode }) {
  const user = await requireUser("marketing.read");
  const [campaigns, pending] = await Promise.all([listCampaigns(db), hasPermission(user, "approvals.decide") ? listApprovals(db, "PENDING", user) : []]);
  return (
    <section>
      <SectionNav
        label="Marketing sections"
        items={[
          { href: "/marketing", label: "Overview", exact: true },
          // A single campaign's page belongs under Campaigns.
          { href: "/marketing/campaigns", label: "Campaigns", also: "^/marketing/[0-9a-f-]{36}$" },
          { href: "/marketing/content", label: "Content calendar" },
          { href: "/marketing/agents", label: "Agents" },
          { href: "/marketing/approvals", label: "Approvals", waiting: pending.filter(isMarketingApproval).length },
        ]}
      />
      {children}
      {hasPermission(user, "agents.use") && <SekaniPanel campaignName={currentCampaign(campaigns)?.name ?? null} />}
    </section>
  );
}
