import Image from "next/image";
import Link from "next/link";
import { listCampaigns, listContent } from "@services/marketing";
import { hasPermission } from "@services/rbac";
import { formatDate } from "@/lib/format";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { PrintButton } from "../_components/print-button";
import { getSocialMetrics } from "../_data/connections";
import { getLeadSummary } from "../_data/leads";
import { CHANNEL_LABELS, parseDays, ranges } from "../_data/summary";

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await requireUser("marketing.read");
  const days = parseDays((await searchParams).days);
  const { current } = ranges(days);
  const [campaigns, content, social, leads] = await Promise.all([listCampaigns(db), listContent(db), getSocialMetrics(current), hasPermission(user, "crm.read") ? getLeadSummary(days) : null]);
  const published = content.filter((item) => item.status === "PUBLISHED" && item.publishDate && item.publishDate > current.from && item.publishDate <= current.to).length;
  const active = campaigns.filter((campaign) => campaign.status === "ACTIVE").length;
  const rows: [string, string, string][] = [
    ["Views", social?.views ? String(social.views.value) : "No data", social?.views?.previous?.toString() ?? "No data"],
    ["Engagement", social?.engagement ? `${social.engagement.value}%` : "No data", social?.engagement?.previous != null ? `${social.engagement.previous}%` : "No data"],
    ["New followers", social?.followers ? String(social.followers.value) : "No data", social?.followers?.previous?.toString() ?? "No data"],
    ["Campaign leads", leads ? String(leads.total) : "No access", leads ? String(leads.previous) : "No access"],
    ["Content published", String(published), "Not compared"],
    ["Active campaigns, today", String(active), "Not compared"],
  ];
  const best = leads?.byChannel[0];
  return (
    <article className="mx-auto max-w-[210mm] bg-card p-8 text-sm text-black print:p-0">
      <div data-print-hide className="mb-4 flex justify-between gap-3"><Link href={`/marketing?days=${days}`} className="text-link underline">Back to overview</Link><PrintButton /></div>
      <Image src="/brand/notify-labs-logo-light.png" alt="Notify Labs" width={180} height={57} className="mb-4 h-auto w-44 brightness-0" />
      <div className="border-t-2 border-black pt-4">
        <h1 className="text-3xl font-semibold">Marketing report</h1>
        <p>{formatDate(current.from)} to {formatDate(current.to)}.</p>
      </div>
      <h2 className="mt-5 mb-1 text-base font-semibold">Summary</h2>
      <p>{leads ? `Campaigns brought ${leads.total} ${leads.total === 1 ? "lead" : "leads"} in the last ${days} days, against ${leads.previous} in the ${days} days before.` : "Lead figures need CRM access."} {published} content {published === 1 ? "item was" : "items were"} recorded as published.</p>
      <table className="mt-4 w-full border-collapse text-left">
        <thead><tr className="border-b border-black"><th scope="col" className="py-2">Measure</th><th scope="col">This period</th><th scope="col">Period before</th></tr></thead>
        <tbody>{rows.map(([measure, now, before]) => <tr key={measure} className="border-b border-neutral-300"><th scope="row" className="py-2 font-normal">{measure}</th><td>{now}</td><td>{before}</td></tr>)}</tbody>
      </table>
      <h2 className="mt-5 mb-1 text-base font-semibold">What worked</h2>
      <p>{best && best.channel !== "unrecorded" ? `${CHANNEL_LABELS[best.channel]} was recorded on the most leads: ${best.count}.` : "There is not enough data to say what worked."}</p>
      <h2 className="mt-5 mb-1 text-base font-semibold">What to do next</h2>
      <ul className="list-disc pl-5">
        {!social && <li>Connect the social accounts, so views, engagement and followers can be measured.</li>}
        <li>Record the channel as the source on every lead, and choose its campaign.</li>
        <li>Mark content as published when it goes out.</li>
      </ul>
      <h2 className="mt-5 mb-1 text-base font-semibold">Limits of this report</h2>
      <p>{social ? "" : "No social accounts are connected, so there are no view, engagement or follower figures. "}Leads count only when tagged with a campaign, and their channel comes from free text. Figures show what happened together, not what caused it.</p>
    </article>
  );
}
