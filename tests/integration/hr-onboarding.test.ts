import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  addChecklistItem, CHECKLIST_TEMPLATES, createAsset, employeeChecklists, issueAsset, listAssets, openChecklists, removeChecklistItem, returnAsset, setChecklistItem, startChecklist, updateAsset,
} from "../../packages/services/src/hr-onboarding";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createEmployee } from "../../packages/services/src/people";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let hr: Actor, founder: Actor, finance: Actor;
let employeeId: string;

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  hr = await actorFor("hr@example.test", ["HR"]);
  founder = await actorFor("founder@example.test", ["FOUNDER_DIRECTOR"]);
  finance = await actorFor("finance@example.test", ["FINANCE"]);
  employeeId = (await createEmployee(prisma, hr, { fullName: "Wanjiku Kamau", startDate: new Date("2030-03-10") })).id;
});
afterAll(() => prisma.$disconnect());

const items = async () => (await employeeChecklists(prisma, hr, employeeId)).items;

describe("checklists", () => {
  it("creates the onboarding list once, with dates counted from the start date", async () => {
    await startChecklist(prisma, hr, employeeId, { kind: "ONBOARDING" });
    const list = await items();
    expect(list).toHaveLength(CHECKLIST_TEMPLATES.ONBOARDING.length);
    expect(list.find((item) => item.title === "Written contract signed")?.dueDate).toEqual(new Date("2030-03-09"));
    await expect(startChecklist(prisma, hr, employeeId, { kind: "ONBOARDING" })).rejects.toThrow("already been started");
    expect((await openChecklists(prisma, hr, new Date("2030-03-10")))[0]).toMatchObject({ employeeId, open: list.length, overdue: 5 });
  });

  it("needs a start date to onboard and a last day to offboard", async () => {
    const undated = (await createEmployee(prisma, hr, { fullName: "No Date" })).id;
    await expect(startChecklist(prisma, hr, undated, { kind: "ONBOARDING" })).rejects.toThrow("start date");
    await expect(startChecklist(prisma, hr, undated, { kind: "OFFBOARDING" })).rejects.toThrow("last working day");
    await expect(startChecklist(prisma, hr, employeeId, { kind: "OFFBOARDING", lastDay: new Date("2030-01-01") })).rejects.toThrow("before the start date");
    await startChecklist(prisma, hr, employeeId, { kind: "OFFBOARDING", lastDay: new Date("2030-06-30") });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: employeeId } })).endDate).toEqual(new Date("2030-06-30"));
  });

  it("keeps completed items and lets others be removed", async () => {
    const { id } = await addChecklistItem(prisma, hr, employeeId, { kind: "ONBOARDING", title: "Order business cards", owner: "HR" });
    await expect(addChecklistItem(prisma, hr, employeeId, { kind: "ONBOARDING", title: "Order business cards", owner: "HR" })).rejects.toThrow("already on");
    await setChecklistItem(prisma, hr, id, true);
    expect((await items())[0].doneBy?.email).toBe("hr@example.test");
    await expect(removeChecklistItem(prisma, hr, id)).rejects.toThrow("cannot be removed");
    await setChecklistItem(prisma, hr, id, false);
    await removeChecklistItem(prisma, hr, id);
    expect(await items()).toEqual([]);
  });
});

describe("assets", () => {
  it("has one holder at a time and blocks the offboarding item until it is returned", async () => {
    const { id } = await createAsset(prisma, hr, { tag: "NT-1", name: "Laptop" });
    await expect(createAsset(prisma, hr, { tag: "NT-1", name: "Other" })).rejects.toThrow("already has that tag");
    const other = (await createEmployee(prisma, hr, { fullName: "Otieno" })).id;
    const attempts = await Promise.allSettled([issueAsset(prisma, hr, id, { employeeId }), issueAsset(prisma, hr, id, { employeeId: other })]);
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    await returnAsset(prisma, hr, id);
    await issueAsset(prisma, hr, id, { employeeId });

    await startChecklist(prisma, hr, employeeId, { kind: "OFFBOARDING", lastDay: new Date("2030-06-30") });
    const item = (await items()).find((row) => row.title === "Return company assets")!;
    await expect(setChecklistItem(prisma, hr, item.id, true)).rejects.toThrow("return");
    await expect(updateAsset(prisma, hr, id, { retired: true })).rejects.toThrow("return");
    await returnAsset(prisma, hr, id);
    await expect(returnAsset(prisma, hr, id)).rejects.toThrow("not issued");
    await setChecklistItem(prisma, hr, item.id, true);
    await updateAsset(prisma, hr, id, { retired: true });
    await expect(issueAsset(prisma, hr, id, { employeeId })).rejects.toThrow("retired");
    expect((await listAssets(prisma, hr))[0]).toMatchObject({ status: "RETIRED", holder: null });
  });
});

describe("access", () => {
  it("is refused without HR permission, and a director can only read", async () => {
    await expect(employeeChecklists(prisma, finance, employeeId)).rejects.toMatchObject({ status: 403 });
    await expect(listAssets(prisma, finance)).rejects.toMatchObject({ status: 403 });
    await expect(openChecklists(prisma, finance)).rejects.toMatchObject({ status: 403 });
    await expect(listAssets(prisma, founder)).resolves.toEqual([]);
    await expect(startChecklist(prisma, founder, employeeId, { kind: "ONBOARDING" })).rejects.toMatchObject({ status: 403 });
    await expect(createAsset(prisma, founder, { tag: "NT-2", name: "Phone" })).rejects.toMatchObject({ status: 403 });
  });
});
