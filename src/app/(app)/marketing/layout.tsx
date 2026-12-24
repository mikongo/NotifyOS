import { Outfit } from "next/font/google";
import type { ReactNode } from "react";
import { listApprovals } from "@services/approvals";
import { listCampaigns } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { SekaniPanel } from "./_components/sekani-panel";
import { MarketingTabs } from "./_components/tabs";
import { currentCampaign, isMarketingApproval } from "./_data/summary";

const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit" });

export default async function MarketingLayout({ children }: { children: ReactNode }) {
  const user = await requireUser("marketing.read");
  const [campaigns, pending] = await Promise.all([listCampaigns(db), hasPermission(user, "approvals.decide") ? listApprovals(db, "PENDING") : []]);
  return (
    <section data-brand="marketing" className={`${outfit.variable} [&_h1]:font-(family-name:--font-outfit) [&_h2]:font-(family-name:--font-outfit) [&_h3]:font-(family-name:--font-outfit)`}>
      <MarketingTabs waiting={pending.filter(isMarketingApproval).length} />
      {children}
      {hasPermission(user, "agents.use") && <SekaniPanel campaignName={currentCampaign(campaigns)?.name ?? null} />}
    </section>
  );
}
