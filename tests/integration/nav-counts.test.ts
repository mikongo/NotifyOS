import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadSessionUser } from "../../packages/services/src/identity";
import { navCounts } from "../../packages/services/src/nav-counts";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const NOW = new Date("2027-01-05T08:00:00+03:00");
async function person(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

it("counts only the person's own open tasks that are due, and their own unread messages", async () => {
  const amina = await person("amina@example.test", ["TEAM_MEMBER"]);
  const brian = await person("brian@example.test", ["TEAM_MEMBER"]);
  const task = (assigneeId: string, day: string, status: "TODO" | "DONE" = "TODO") => prisma.task.create({ data: { title: day, assigneeId, status, dueDate: new Date(`${day}T00:00:00Z`) } });
  await task(amina.id, "2027-01-02");
  await task(amina.id, "2027-01-05");
  await task(amina.id, "2027-01-06");
  await task(amina.id, "2027-01-01", "DONE");
  await task(brian.id, "2027-01-01");
  const message = (userId: string, readAt: Date | null) => prisma.sekaniMessage.create({ data: { userId, kind: "DUE_SOON", title: "Good morning", body: "Hello", dedupeKey: randomUUID(), readAt } });
  await message(amina.id, null);
  await message(amina.id, NOW);
  await message(brian.id, null);
  expect(await navCounts(prisma, amina, NOW)).toEqual({ ai: 1, approvals: 0, tasks: 2, email: 0 });
});

it("counts approvals for people who can decide them, never their own requests", async () => {
  const founder = await person("founder@example.test", ["FOUNDER_DIRECTOR"]);
  const member = await person("member@example.test", ["TEAM_MEMBER"]);
  const ask = (requestedBy: string) => prisma.approvalRequest.create({ data: { action: "invoice.issue", entityType: "Invoice", entityId: randomUUID(), summary: "Issue it", requestedBy, payload: {} } });
  await ask(member.id);
  await ask(founder.id);
  expect((await navCounts(prisma, founder, NOW)).approvals).toBe(1);
  expect((await navCounts(prisma, member, NOW)).approvals).toBe(0);
});
