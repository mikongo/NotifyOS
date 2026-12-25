import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { decideApproval, listApprovals } from "../../packages/services/src/approvals";
import { contentApprovalStates } from "../../packages/services/src/content-approval";
import { addVersion, uploadDocument } from "../../packages/services/src/documents";
import { AppError } from "../../packages/services/src/errors";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createContent, requestContentApproval, updateContent } from "../../packages/services/src/marketing";
import { listNotifications } from "../../packages/services/src/notifications";
import { sekaniCheckIn } from "../../packages/services/src/sekani";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const code = (error: unknown) => (error instanceof AppError ? error.code : String(error));
const date = new Date("2027-01-15");

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}

async function setup() {
  const writer = await actorFor("writer@example.test", ["MARKETING"]);
  const director = await actorFor("director@example.test", ["FOUNDER_DIRECTOR"]);
  const finance = await actorFor("finance@example.test", ["FINANCE"]);
  const item = await createContent(prisma, writer, { title: "Launch post", channel: "LinkedIn", publishDate: date, status: "DRAFT" });
  return { writer, director, finance, item };
}

const content = (id: string) => prisma.contentItem.findUniqueOrThrow({ where: { id } });
const state = async (id: string) => (await contentApprovalStates(prisma, [await content(id)]))[id];

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe("approving a post", () => {
  it("keeps an exact copy, and schedules without publishing", async () => {
    const { writer, director, item } = await setup();
    const { id } = await requestContentApproval(prisma, writer, item.id, { text: "We are live.", files: ["teaser.mp4"] });
    const request = await prisma.approvalRequest.findUniqueOrThrow({ where: { id } });
    expect(request.payload).toMatchObject({ title: "Launch post", text: "We are live.", channel: "LinkedIn", publishDate: date.toISOString(), files: ["teaser.mp4"] });
    expect(await state(item.id)).toEqual({ waiting: true });

    await decideApproval(prisma, director, id, { approved: true });
    expect((await content(item.id)).status).toBe("SCHEDULED");
    expect(await state(item.id)).toMatchObject({ waiting: false, approvedBy: "director@example.test" });
  });

  it("says what is missing, and allows one waiting request", async () => {
    const { writer } = await setup();
    const bare = await createContent(prisma, writer, { title: "Bare", status: "DRAFT" });
    await expect(requestContentApproval(prisma, writer, bare.id, { text: "x" })).rejects.toThrow("a channel and a publish date");
    const idea = await createContent(prisma, writer, { title: "Idea", channel: "Email", publishDate: date });
    await expect(requestContentApproval(prisma, writer, idea.id, { text: "x" })).rejects.toThrow("Only a draft");
    const item = await createContent(prisma, writer, { title: "Once", channel: "Email", publishDate: date, status: "DRAFT" });
    await requestContentApproval(prisma, writer, item.id, { text: "x" });
    await expect(requestContentApproval(prisma, writer, item.id, { text: "y" })).rejects.toSatisfy((e) => code(e) === "conflict");
  });

  it("never lets the requester decide, Super Admins included", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const item = await createContent(prisma, admin, { title: "Mine", channel: "Email", publishDate: date, status: "DRAFT" });
    const { id } = await requestContentApproval(prisma, admin, item.id, { text: "x" });
    await expect(decideApproval(prisma, admin, id, { approved: true })).rejects.toSatisfy((e) => code(e) === "forbidden");
  });

  it("hides it from, and refuses, someone who decides approvals but not marketing", async () => {
    const { writer, director, finance, item } = await setup();
    const { id } = await requestContentApproval(prisma, writer, item.id, { text: "Secret until launch" });
    expect(await listApprovals(prisma, "PENDING", finance)).toEqual([]);
    expect(await listApprovals(prisma, "PENDING")).toEqual([]);
    expect(await listApprovals(prisma, "PENDING", director)).toHaveLength(1);
    expect((await listNotifications(prisma, finance.id)).items).toEqual([]);
    expect((await listNotifications(prisma, director.id)).items[0]).toMatchObject({ title: "Approval needed", href: "/marketing/approvals" });
    expect((await sekaniCheckIn(prisma, finance)).approvalsWaiting).toBeFalsy();
    await expect(decideApproval(prisma, finance, id, { approved: true })).rejects.toSatisfy((e) => code(e) === "forbidden");
  });

  it("needs a reason to reject, and leaves the draft", async () => {
    const { writer, director, item } = await setup();
    const { id } = await requestContentApproval(prisma, writer, item.id, { text: "x" });
    await expect(decideApproval(prisma, director, id, { approved: false })).rejects.toSatisfy((e) => code(e) === "bad_request");
    await decideApproval(prisma, director, id, { approved: false, note: "Changes requested: shorter" });
    expect((await content(item.id)).status).toBe("DRAFT");
    expect(await state(item.id)).toBeUndefined();
    expect((await listNotifications(prisma, writer.id)).items[0].body).toContain("Changes requested: shorter");
  });

  it("locks the item while waiting, but not its link", async () => {
    const { writer, director, item } = await setup();
    await requestContentApproval(prisma, writer, item.id, { text: "x" });
    for (const change of [{ title: "Other" }, { channel: "Email" }, { publishDate: new Date("2027-02-01") }, { status: "IDEA" as const }]) {
      await expect(updateContent(prisma, director, item.id, change)).rejects.toSatisfy((e) => code(e) === "conflict");
    }
    // The update form sends unchanged values back with the link.
    await expect(updateContent(prisma, writer, item.id, { status: "DRAFT", publishDate: date, url: "https://example.test/p" })).resolves.toBeTruthy();
  });

  it("refuses to approve an item that changed underneath the request", async () => {
    const { writer, director, item } = await setup();
    const { id } = await requestContentApproval(prisma, writer, item.id, { text: "x" });
    await prisma.contentItem.update({ where: { id: item.id }, data: { title: "Changed" } });
    await expect(decideApproval(prisma, director, id, { approved: true })).rejects.toThrow("changed since");
    expect((await content(item.id)).status).toBe("DRAFT");
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status).toBe("PENDING");
  });

  it("returns a changed item to draft for good, and lets an unchanged one be published", async () => {
    const { writer, director, item } = await setup();
    const first = await requestContentApproval(prisma, writer, item.id, { text: "x" });
    await decideApproval(prisma, director, first.id, { approved: true });
    await updateContent(prisma, writer, item.id, { title: "Edited" });
    expect((await content(item.id)).status).toBe("DRAFT");
    // Undoing the edit does not bring the approval back.
    await updateContent(prisma, writer, item.id, { title: "Launch post" });
    await updateContent(prisma, writer, item.id, { status: "SCHEDULED" });
    expect(await state(item.id)).toBeUndefined();

    await updateContent(prisma, writer, item.id, { status: "DRAFT" });
    const second = await requestContentApproval(prisma, writer, item.id, { text: "x" });
    await decideApproval(prisma, director, second.id, { approved: true });
    await expect(updateContent(prisma, writer, item.id, { status: "PUBLISHED" })).rejects.toSatisfy((e) => code(e) === "forbidden");
    await updateContent(prisma, director, item.id, { status: "PUBLISHED" });
    await updateContent(prisma, writer, item.id, { url: "https://example.test/post" });
    expect((await content(item.id)).status).toBe("PUBLISHED");
    expect(await state(item.id)).toMatchObject({ waiting: false });
  });

  it("checks document access, and refuses a replaced attachment", async () => {
    const { writer, director, item } = await setup();
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "HR" } });
    const file = { filename: "plan.txt", bytes: new TextEncoder().encode("plan") };
    const hidden = await uploadDocument(prisma, director, { ...file, visibility: "ROLES", roleIds: [role.id] });
    await expect(requestContentApproval(prisma, writer, item.id, { text: "x", documentIds: [hidden.id] })).rejects.toThrow("cannot be attached");

    const open = await uploadDocument(prisma, writer, file);
    const { id } = await requestContentApproval(prisma, writer, item.id, { text: "x", documentIds: [open.id] });
    await addVersion(prisma, writer, open.id, { filename: "plan.txt", bytes: new TextEncoder().encode("new plan") });
    await expect(decideApproval(prisma, director, id, { approved: true })).rejects.toThrow("attachment has changed");
  });
});
