import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { decideApproval } from "../../packages/services/src/approvals";
import { AppError } from "../../packages/services/src/errors";
import {
  authenticateCredentials, authorizeGoogleSignIn, createInvitation, createPasswordReset, loadSessionUser, setUserRoles, setUserStatus,
} from "../../packages/services/src/identity";
import { createContent, requestContentApproval } from "../../packages/services/src/marketing";
import { makeMarketingKey, marketingAgentsFromKey, marketingAgentsStatus, testMarketingAccess, turnOffMarketingKey } from "../../packages/services/src/marketing-team";
import { MARKETING_AGENTS_EMAIL } from "../../packages/services/src/service-accounts";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const code = (error: unknown) => (error instanceof AppError ? error.code : String(error));

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}

async function setup() {
  const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
  const { key } = await makeMarketingKey(prisma, admin);
  const agents = await prisma.user.findUniqueOrThrow({ where: { email: MARKETING_AGENTS_EMAIL }, include: { roles: { include: { role: true } } } });
  return { admin, key, agents };
}

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe("marketing agents' key", () => {
  it("makes one user with the MARKETING role, and stores and logs no key", async () => {
    const { admin, key, agents } = await setup();
    expect(agents).toMatchObject({ name: "Marketing agents", passwordHash: null, status: "ACTIVE", emailNotifications: false });
    expect(agents.roles.map((r) => r.role.name)).toEqual(["MARKETING"]);
    const user = await marketingAgentsFromKey(prisma, key);
    expect(user.id).toBe(agents.id);
    expect((await marketingAgentsStatus(prisma)).lastUsedAt).not.toBeNull();

    await makeMarketingKey(prisma, admin);
    expect(await prisma.user.count({ where: { email: MARKETING_AGENTS_EMAIL } })).toBe(1);
    const saved = JSON.stringify([await prisma.companySetting.findMany(), await prisma.auditLog.findMany()]);
    expect(saved).not.toContain(key);
    expect((await prisma.auditLog.findMany({ where: { action: { startsWith: "marketing_agents." } } })).map((a) => a.action).sort())
      .toEqual(["marketing_agents.key_create", "marketing_agents.key_replace"]);
  });

  it("refuses a wrong, replaced or turned-off key, and a suspended user", async () => {
    const { admin, key, agents } = await setup();
    const refused = (value: string | null) => expect(marketingAgentsFromKey(prisma, value)).rejects.toSatisfy((e) => code(e) === "unauthenticated");
    await refused(null);
    await refused("nmk_wrong");
    const next = await makeMarketingKey(prisma, admin);
    await refused(key);

    await setUserStatus(prisma, admin, agents.id, "SUSPENDED");
    await refused(next.key);
    expect((await testMarketingAccess(prisma)).ok).toBe(false);
    // It never accepted an invitation, but can still be switched back on.
    await setUserStatus(prisma, admin, agents.id, "ACTIVE");
    expect((await testMarketingAccess(prisma)).ok).toBe(true);

    await turnOffMarketingKey(prisma, admin);
    await refused(next.key);
    expect((await marketingAgentsStatus(prisma)).on).toBe(false);
  });

  it("cannot be signed in to, invited, reset or given other roles", async () => {
    const { admin, agents } = await setup();
    const forbidden = (action: Promise<unknown>) => expect(action).rejects.toSatisfy((e) => code(e) === "forbidden");
    await forbidden(createPasswordReset(prisma, admin, agents.id));
    await forbidden(createInvitation(prisma, admin, { email: MARKETING_AGENTS_EMAIL, roleNames: ["MARKETING"] }));
    await forbidden(setUserRoles(prisma, admin, agents.id, ["MARKETING", "FOUNDER_DIRECTOR"]));
    await expect(authenticateCredentials(prisma, { email: MARKETING_AGENTS_EMAIL, password: "anything-at-all-here", ip: "test" })).rejects.toThrow("invalid");
    expect(await authorizeGoogleSignIn(prisma, { email: MARKETING_AGENTS_EMAIL, emailVerified: true })).toBeNull();
  });

  it("lets a Founder Director approve what the agents ask for", async () => {
    const { key } = await setup();
    const director = await actorFor("director@example.test", ["FOUNDER_DIRECTOR"]);
    const agents = await marketingAgentsFromKey(prisma, key);
    const item = await createContent(prisma, agents, { title: "Agent post", channel: "Instagram", publishDate: new Date("2027-01-15"), status: "DRAFT" });
    const { id } = await requestContentApproval(prisma, agents, item.id, { text: "Hello" });
    await expect(decideApproval(prisma, agents, id, { approved: true })).rejects.toSatisfy((e) => code(e) === "forbidden");
    await decideApproval(prisma, director, id, { approved: true });
    expect((await prisma.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("SCHEDULED");
  });
});
