import { describe, expect, it } from "vitest";
import { channelOf, currentCampaign, isMarketingApproval, parseDays, summariseLeads } from "../../src/app/(app)/marketing/_data/summary";
import { isoDay, weekStart } from "../../src/app/(app)/marketing/_data/week";

const now = new Date("2026-12-24T12:00:00Z");
const lead = (daysAgo: number, source: string | null, campaignId: string | null = "c") => ({ createdAt: new Date(now.getTime() - daysAgo * 86400000), source, campaignId });

describe("marketing page figures", () => {
  it("counts only campaign leads, against the period before", () => {
    const result = summariseLeads([lead(1, "LinkedIn"), lead(2, "linkedin ads"), lead(3, null), lead(4, "Instagram", null), lead(10, "email")], 7, now);
    expect(result).toEqual({ total: 3, previous: 1, byChannel: [{ channel: "linkedin", count: 2 }, { channel: "unrecorded", count: 1 }] });
  });

  it("only recognises a channel the source names", () => {
    expect(channelOf("Referral")).toBe("other");
    expect(channelOf("  ")).toBe("unrecorded");
  });

  it("falls back to 30 days", () => {
    expect([parseDays("7"), parseDays("90"), parseDays("8"), parseDays(undefined)]).toEqual([7, 90, 30, 30]);
  });

  it("prefers a running campaign", () => {
    expect(currentCampaign([{ status: "PLANNED" }, { status: "ACTIVE" }])).toEqual({ status: "ACTIVE" });
    expect(currentCampaign([{ status: "COMPLETED" }])).toBeNull();
  });

  it("keeps other modules' approvals out", () => {
    expect(isMarketingApproval({ action: "agent.action", payload: { permission: "marketing.write" } })).toBe(true);
    expect(isMarketingApproval({ action: "agent.action", payload: { permission: "finance.write" } })).toBe(false);
    expect(isMarketingApproval({ action: "invoice.issue", payload: {} })).toBe(false);
    expect(isMarketingApproval({ action: "content.publish", payload: {} })).toBe(true);
  });

  it("starts a week on Monday", () => {
    expect(isoDay(weekStart("2026-12-27"))).toBe("2026-12-21");
    expect(isoDay(weekStart("nonsense", now))).toBe("2026-12-21");
  });
});
