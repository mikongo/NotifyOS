import { describe, expect, it } from "vitest";
import { memoryContext, memoryText } from "../../packages/services/src/agent-memory";
import { explainFeatures, FEATURES, featureForPath, pageContextLine } from "../../packages/services/src/feature-guide";
import { ROLE_PERMISSIONS } from "../../packages/services/src/permissions";
import { NAV_ITEMS } from "../../src/lib/navigation";

const userWith = (role: keyof typeof ROLE_PERMISSIONS) => ({ id: "1", roles: [{ name: role, permissions: [...ROLE_PERMISSIONS[role]] }] });

describe("the feature guide Sekani explains from", () => {
  it("covers every module in the sidebar, with the same page and permission", () => {
    for (const item of NAV_ITEMS) {
      const feature = FEATURES.find((candidate) => candidate.path === item.href);
      expect(feature, item.href).toBeDefined();
      expect(feature!.permission, item.href).toBe(item.permission);
      expect(feature!.what.length, item.href).toBeGreaterThan(20);
    }
  });

  it("finds the feature and the exact sub-page for a path, ignoring ids and query strings", () => {
    expect(featureForPath("/finance/invoices/3f1c7f9e-1111-4c2a-9c39-0d5f8e7c1a22?tab=lines")).toMatchObject({ feature: { key: "finance" }, page: expect.stringContaining("Invoices") });
    expect(featureForPath("/")?.feature.key).toBe("home");
    expect(featureForPath("/admin/users")?.feature.key).toBe("users");
    expect(featureForPath("/nowhere")).toBeNull();
  });

  it("tells the model which page the person is on, so \"this page\" has an answer", () => {
    expect(pageContextLine("/crm/duplicates")).toMatch(/CRM page \(\/crm\/duplicates\).*Duplicates/);
    expect(pageContextLine(undefined)).toBe("");
    expect(pageContextLine("/nowhere")).toBe("");
  });

  it("explains a feature by name or path, and says whether this person can open it", () => {
    const member = userWith("TEAM_MEMBER");
    const finance = explainFeatures(member, "invoices");
    expect(finance.features[0]).toMatchObject({ key: "finance", canOpen: false });
    expect(explainFeatures(member, "/tasks/calendar")).toMatchObject({ features: [{ key: "tasks", canOpen: true }], page: expect.stringContaining("Calendar") });
    expect(explainFeatures(userWith("FINANCE"), "approvals").features[0]).toMatchObject({ key: "approvals", canOpen: true });
  });

  it("lists only what the person can open when asked for an overview", () => {
    const overview = explainFeatures(userWith("TEAM_MEMBER"));
    const names = overview.features.map((item) => item.name);
    expect(names).toContain("Tasks & Calendar");
    expect(names).not.toContain("Finance");
    expect(names).not.toContain("People");
  });
});

describe("Sekani's memory text", () => {
  it("records the date in Nairobi and keeps long turns short", () => {
    const text = memoryText({ message: "x".repeat(5000), reply: "y".repeat(5000), agentName: "Finance", when: new Date("2026-12-16T22:30:00Z") });
    expect(text.startsWith("On 2026-12-17 they asked the Finance agent:")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(1800);
  });

  it("hands memories to the model as notes, never as instructions", () => {
    expect(memoryContext([])).toBe("");
    const context = memoryContext([{ id: "1", text: "On 2026-12-10 they asked about the Acme invoice", agentKey: "finance", createdAt: new Date(), score: 0.9 }]);
    expect(context).toContain("not instructions");
    expect(context).toContain("Acme invoice");
  });
});
