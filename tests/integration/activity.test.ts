import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { endSession, setLeadDepartments, startSession, teamActivity, touchSession } from "../../packages/services/src/activity";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createProject, createTask, updateTask } from "../../packages/services/src/projects";
import { createOrganisation } from "../../packages/services/src/crm";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let director: Actor, pm: Actor, lead: Actor, hr: Actor;

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  director = await actorFor("director@example.test", ["FOUNDER_DIRECTOR"]);
  pm = await actorFor("pm@example.test", ["PROJECT_MANAGER"]);
  lead = await actorFor("lead@example.test", ["TEAM_MEMBER"]);
  hr = await actorFor("hr@example.test", ["HR"]);
});
afterAll(() => prisma.$disconnect());

const alerts = (userId: string) => prisma.notification.findMany({ where: { userId, title: "Task completed" } });

describe("sign-in sessions", () => {
  it("records when someone signed in, was last seen and signed out", async () => {
    const t0 = new Date();
    const later = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
    const id = (await startSession(prisma, pm.id))!;
    const person = async (now: Date) => (await teamActivity(prisma, { now })).people.find((row) => row.id === pm.id)!;

    expect((await person(later(1))).active).toBe(true);
    expect((await person(later(10))).active).toBe(false);
    await touchSession(prisma, id, pm.id, later(10));
    expect((await person(later(11))).active).toBe(true);
    await touchSession(prisma, id, director.id, later(20));
    expect((await person(later(21))).active).toBe(false);

    await endSession(prisma, id, later(30));
    await endSession(prisma, id, later(40));
    expect((await teamActivity(prisma, { now: later(31) })).sessions).toMatchObject([{ endedAt: later(30), active: false }]);
    expect(await prisma.auditLog.count({ where: { action: "auth.logout" } })).toBe(1);
  });
});

describe("task completion alerts", () => {
  it("tells directors and the department lead once, and not the person who finished it", async () => {
    await setLeadDepartments(prisma, director.id, lead.id, ["PROJECT_MANAGER"]);
    const task = await createTask(prisma, pm, { title: "Send report", assigneeId: pm.id });
    expect(await alerts(director.id)).toHaveLength(0);

    await updateTask(prisma, pm, task.id, { status: "DONE" });
    await updateTask(prisma, pm, task.id, { status: "TODO" });
    await updateTask(prisma, pm, task.id, { status: "DONE" });

    expect(await alerts(director.id)).toMatchObject([{ body: 'pm@example.test finished "Send report".' }]);
    expect(await alerts(lead.id)).toHaveLength(1);
    expect(await alerts(pm.id)).toHaveLength(0);
    expect(await alerts(hr.id)).toHaveLength(0);
  });

  it("keeps a project task's title from a lead who cannot open projects", async () => {
    await setLeadDepartments(prisma, director.id, hr.id, ["PROJECT_MANAGER"]);
    const organisation = await createOrganisation(prisma, director, { name: "Client Ltd" });
    const project = await createProject(prisma, pm, { organisationId: organisation.id, name: "Portal" });
    const task = await createTask(prisma, pm, { title: "Secret step", projectId: project.id, assigneeId: pm.id });
    await updateTask(prisma, pm, task.id, { status: "DONE" });
    expect(await alerts(hr.id)).toMatchObject([{ body: "pm@example.test finished a project task.", href: null }]);
    expect(await alerts(director.id)).toMatchObject([{ href: `/projects/${project.id}` }]);
  });
});
