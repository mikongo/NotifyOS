/** Central permission catalogue. Roles and grants live in the database; this is what the seed writes. */
export const PERMISSIONS = [
  "dashboard.read",
  "crm.read", "crm.write",
  "sales.read", "sales.write",
  "finance.read", "finance.write", "finance.approve",
  "projects.read", "projects.write",
  "marketing.read", "marketing.write", "marketing.approve",
  "partnerships.read", "partnerships.write",
  "fundraising.read", "fundraising.write", "fundraising.approve",
  "hr.read", "hr.write", "hr.sensitive",
  "documents.read", "documents.write", "documents.approve",
  "tasks.read", "tasks.write",
  "email.read", "email.write", "email.send",
  "agents.use", "agents.manage",
  "workflows.manage",
  "approvals.decide",
  "users.manage",
  "integrations.manage",
  "deployments.read", "deployments.manage",
  "audit.read",
  "settings.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  "SUPER_ADMIN", "FOUNDER_DIRECTOR", "BUSINESS_DEVELOPMENT", "FINANCE",
  "PROJECT_MANAGER", "MARKETING", "MARKETING_LEAD", "HR", "FUNDRAISING", "TEAM_MEMBER", "AI_SERVICE",
] as const;

/** The system pages: only Super Admins open these. */
const SYSTEM_PERMISSIONS: readonly string[] = ["users.manage", "integrations.manage", "workflows.manage", "audit.read", "settings.manage"];

/**
 * SUPER_ADMIN holds "*". Directors see every business page, and HR records read-only. Everyone else gets their own
 * department. The company-wide Executive Dashboard is for directors.
 */
export const ROLE_PERMISSIONS: Record<(typeof ROLES)[number], readonly (Permission | "*")[]> = {
  SUPER_ADMIN: ["*"],
  FOUNDER_DIRECTOR: PERMISSIONS.filter((p) => !SYSTEM_PERMISSIONS.includes(p) && (!p.startsWith("hr.") || p === "hr.read")),
  BUSINESS_DEVELOPMENT: ["crm.read", "crm.write", "sales.read", "sales.write", "partnerships.read", "partnerships.write", "fundraising.read", "fundraising.write", "documents.read", "tasks.read", "tasks.write", "agents.use"],
  FINANCE: ["finance.read", "finance.write", "finance.approve", "crm.read", "sales.read", "projects.read", "documents.read", "tasks.read", "tasks.write", "agents.use", "approvals.decide"],
  PROJECT_MANAGER: ["projects.read", "projects.write", "crm.read", "documents.read", "documents.write", "tasks.read", "tasks.write", "agents.use"],
  MARKETING: ["marketing.read", "marketing.write", "crm.read", "sales.read", "documents.read", "documents.write", "tasks.read", "tasks.write", "agents.use"],
  MARKETING_LEAD: ["marketing.read", "marketing.write", "marketing.approve", "crm.read", "sales.read", "agents.use"],
  HR: ["hr.read", "hr.write", "hr.sensitive", "documents.read", "tasks.read", "tasks.write", "agents.use"],
  // Finds, prepares and tracks grants, competitions, events and calls.
  FUNDRAISING: ["fundraising.read", "fundraising.write", "fundraising.approve", "documents.read", "tasks.read", "tasks.write", "agents.use", "approvals.decide"],
  TEAM_MEMBER: ["projects.read", "documents.read", "tasks.read", "tasks.write"],
  AI_SERVICE: [],
};

/** Holding any of these makes a role an admin role, which only a Super Admin may grant or change. */
export const ADMIN_PERMISSIONS: readonly string[] = ["*", "users.manage"];
