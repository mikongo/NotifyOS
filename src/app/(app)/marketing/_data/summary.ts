import type { Channel, Range } from "./connections";

const DAY = 86400000;
export const PERIODS = [7, 30, 90] as const;

export function parseDays(value: string | string[] | undefined) {
  return PERIODS.find((days) => String(days) === value) ?? 30;
}

export function ranges(days: number, now = new Date()): { current: Range; previous: Range } {
  const from = new Date(now.getTime() - days * DAY);
  return { current: { from, to: now, days }, previous: { from: new Date(from.getTime() - days * DAY), to: from, days } };
}

/** A lead's source is free text, so only the channels it plainly names are recognised. */
export function channelOf(source: string | null): Channel | "unrecorded" {
  const text = source?.trim().toLowerCase();
  if (!text) return "unrecorded";
  if (text.includes("instagram")) return "instagram";
  if (text.includes("linkedin")) return "linkedin";
  if (text.includes("email") || text.includes("e-mail")) return "email";
  return "other";
}

type LeadRow = { campaignId: string | null; source: string | null; createdAt: Date };

/** A marketing lead is one tagged with a campaign. */
export function summariseLeads(leads: LeadRow[], days: number, now = new Date()) {
  const { current, previous } = ranges(days, now);
  const tagged = leads.filter((lead) => lead.campaignId);
  const inCurrent = tagged.filter((lead) => lead.createdAt > current.from && lead.createdAt <= current.to);
  const before = tagged.filter((lead) => lead.createdAt > previous.from && lead.createdAt <= previous.to).length;
  const counts = new Map<Channel | "unrecorded", number>();
  for (const lead of inCurrent) counts.set(channelOf(lead.source), (counts.get(channelOf(lead.source)) ?? 0) + 1);
  return { total: inCurrent.length, previous: before, byChannel: [...counts].map(([channel, count]) => ({ channel, count })).sort((a, b) => b.count - a.count) };
}

export const CHANNEL_LABELS = { instagram: "Instagram", linkedin: "LinkedIn", email: "Email", other: "Other", unrecorded: "Not recorded" } as const;

/** Campaigns that are running come first, then planned ones. */
export function currentCampaign<T extends { status: string }>(campaigns: T[]) {
  return campaigns.find((c) => c.status === "ACTIVE") ?? campaigns.find((c) => c.status === "PLANNED") ?? null;
}

/** Only level 3 agent actions that need a marketing permission belong to Marketing. */
export function isMarketingApproval(item: { action: string; payload: unknown }) {
  const permission = (item.payload as { permission?: unknown } | null)?.permission;
  return item.action === "agent.action" && typeof permission === "string" && permission.startsWith("marketing.");
}
