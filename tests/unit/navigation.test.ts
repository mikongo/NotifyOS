import { describe, expect, it } from "vitest";
import { activeNavItem, landingPath, NAV_ITEMS, visibleNavKeys } from "../../src/lib/navigation";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../../packages/services/src/permissions";

const userWith = (role: keyof typeof ROLE_PERMISSIONS) => ({ id: "1", roles: [{ name: role, permissions: [...ROLE_PERMISSIONS[role]] }] });

describe("navigation", () => {
  it("every item uses a real permission, and hrefs and keys are unique", () => {
    for (const item of NAV_ITEMS) {
      if (item.permission !== "authenticated") expect(PERMISSIONS as readonly string[]).toContain(item.permission);
    }
    expect(new Set(NAV_ITEMS.map((i) => i.href)).size).toBe(NAV_ITEMS.length);
    expect(new Set(NAV_ITEMS.map((i) => i.key)).size).toBe(NAV_ITEMS.length);
  });

  it("every unbuilt module says what is planned", () => {
    for (const item of NAV_ITEMS.filter((i) => !i.built)) expect(item.planned.length, item.key).toBeGreaterThan(0);
  });

  it("Super Admin sees everything", () => {
    expect(visibleNavKeys(userWith("SUPER_ADMIN")).length).toBe(NAV_ITEMS.length);
  });

  it("People is visible only to HR, directors and Super Admin", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) {
      expect(visibleNavKeys(userWith(role)).includes("people"), role).toBe(["HR", "FOUNDER_DIRECTOR", "SUPER_ADMIN"].includes(role));
    }
  });

  it("only Super Admin sees the system pages, and only directors the Executive Dashboard", () => {
    const system = NAV_ITEMS.filter((item) => item.group === "System").map((item) => item.key);
    for (const role of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) {
      const keys = visibleNavKeys(userWith(role));
      expect(keys.some((key) => system.includes(key)), role).toBe(role === "SUPER_ADMIN");
      expect(keys.includes("dashboard"), role).toBe(role === "SUPER_ADMIN" || role === "FOUNDER_DIRECTOR");
    }
  });

  it("each role starts in its own department", () => {
    const expected = {
      SUPER_ADMIN: "/dashboard", FOUNDER_DIRECTOR: "/dashboard", FINANCE: "/finance", MARKETING: "/marketing", MARKETING_LEAD: "/marketing",
      PROJECT_MANAGER: "/projects", TEAM_MEMBER: "/projects", HR: "/people", BUSINESS_DEVELOPMENT: "/sales", FUNDRAISING: "/fundraising", AI_SERVICE: null,
    } as const;
    for (const [role, path] of Object.entries(expected)) expect(landingPath(userWith(role as keyof typeof ROLE_PERMISSIONS)), role).toBe(path);
  });

  it("a role with no permissions sees nothing", () => {
    expect(visibleNavKeys(userWith("AI_SERVICE"))).toEqual([]);
  });

  it("highlights the right item for nested paths", () => {
    expect(activeNavItem("/")).toBeUndefined();
    expect(activeNavItem("/admin/users")?.key).toBe("users");
    expect(activeNavItem("/crm/organisations/123")?.key).toBe("crm");
    expect(activeNavItem("/account")).toBeUndefined();
  });
});
