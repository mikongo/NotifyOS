import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { decideApproval, listApprovals } from "../../packages/services/src/approvals";
import { createOrganisation } from "../../packages/services/src/crm";
import { searchDocuments, setApprovedForAi } from "../../packages/services/src/documents";
import { recordPayment } from "../../packages/services/src/finance";
import { loadSessionUser } from "../../packages/services/src/identity";
import {
  addPlaybookStage, completeStage, createPlaybook, dealChecklist, listPlaybooks, removeDealPlaybook, reopenStage, startDealPlaybook, updatePlaybook, updatePlaybookStage, uploadStageFile,
} from "../../packages/services/src/playbooks";
import { createOpportunity, moveOpportunity, updateOpportunity } from "../../packages/services/src/sales";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";
import { makePdf } from "../support/files";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let seller: Actor, director: Actor, finance: Actor;
let dealId: string;

const file = (name = "cr12.pdf") => ({ filename: name, bytes: new Uint8Array(makePdf(["Directors of the company"])) });

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
  director = await actorFor("director@example.test", ["FOUNDER_DIRECTOR"]);
  finance = await actorFor("finance@example.test", ["FINANCE"]);
  const organisation = await createOrganisation(prisma, seller, { name: "Sahvranta Test Ltd" });
  dealId = (await createOpportunity(prisma, seller, { organisationId: organisation.id, title: "Platform", value: "5000000.00" })).id;
});
afterAll(() => prisma.$disconnect());

const playbook = async (name: string) => (await listPlaybooks(prisma, seller)).find((row) => row.name === name)!;
const stage = async (name: string) => (await dealChecklist(prisma, director, dealId))!.stages.find((row) => row.name === name)!;
const start = async (name = "Large project") => startDealPlaybook(prisma, seller, dealId, (await playbook(name)).id);
const finish = async (name: string, actor: Actor = seller) => completeStage(prisma, actor, (await stage(name)).id);

describe("playbooks", () => {
  it("writes the three defaults once", async () => {
    expect((await listPlaybooks(prisma, seller)).map((row) => row.name)).toEqual(["Large project", "Sekani for universities", "Training"]);
    expect(await listPlaybooks(prisma, seller)).toHaveLength(3);
    expect(await playbook("Large project")).toMatchObject({ depositPercent: 50 });
  });

  it("lets only a director change them, and never changes a deal already started", async () => {
    const large = await playbook("Large project");
    await expect(updatePlaybook(prisma, seller, large.id, { depositPercent: 0 })).rejects.toThrow("Only a director");
    await expect(createPlaybook(prisma, seller, { name: "Mine", depositPercent: 0 })).rejects.toThrow("Only a director");
    await start();
    await updatePlaybook(prisma, director, large.id, { depositPercent: 100 });
    await updatePlaybookStage(prisma, director, large.stages[0]!.id, { name: "First contact", move: "down" });
    await addPlaybookStage(prisma, director, large.id, { name: "Extra", kind: "STANDARD", fromClient: [], weSend: [], doneWhen: "Done", needsFile: false });
    const run = (await dealChecklist(prisma, seller, dealId))!;
    expect(run.depositPercent).toBe(50);
    expect(run.stages.map((row) => row.name)).toEqual(large.stages.map((row) => row.name));
    expect((await playbook("Large project")).stages.slice(0, 2).map((row) => row.name)).toEqual(["Proposal", "First contact"]);
    await expect(createPlaybook(prisma, director, { name: "Training", depositPercent: 100 })).rejects.toThrow("already exists");
  });

  it("keeps stages in order, and refuses people without sales access", async () => {
    await start();
    await expect(start()).rejects.toThrow("already has a checklist");
    await expect(finish("Proposal")).rejects.toThrow('Complete "Enquiry" first');
    await expect(dealChecklist(prisma, await actorFor("member@example.test", ["TEAM_MEMBER"]), dealId)).rejects.toThrow("permission");
    await expect(completeStage(prisma, finance, (await stage("Enquiry")).id)).rejects.toThrow("permission");
    await finish("Enquiry");
    await finish("Proposal");
    await expect(reopenStage(prisma, seller, (await stage("Enquiry")).id)).rejects.toThrow('Reopen "Proposal" first');
    await expect(removeDealPlaybook(prisma, seller, dealId)).rejects.toThrow("completed stages");
  });

  it("removes a checklist chosen by mistake", async () => {
    await start("Training");
    await removeDealPlaybook(prisma, seller, dealId);
    expect(await dealChecklist(prisma, seller, dealId)).toBeNull();
  });
});

describe("company check", () => {
  it("applies only above the threshold", async () => {
    await updateOpportunity(prisma, seller, dealId, { value: "1000000.00" });
    await start();
    expect((await stage("Company check")).state).toBe("NOT_NEEDED");
    await finish("Enquiry");
    await finish("Proposal");
    expect((await stage("Agreement")).state).toBe("CURRENT");
    await updateOpportunity(prisma, seller, dealId, { value: "1000000.01" });
    expect((await stage("Company check")).state).toBe("CURRENT");
    expect((await stage("Agreement")).state).toBe("LOCKED");
  });

  it("needs a file, the fee reference, matching directors and a director's sign-off", async () => {
    await start();
    await finish("Enquiry");
    await finish("Proposal");
    const id = (await stage("Company check")).id;
    const details = { reference: "PVT-TEST1", feeReference: "MPESA-TEST", directorsMatch: true };
    await expect(completeStage(prisma, director, id, details)).rejects.toThrow("Attach the file");
    // Storing files needs documents.write, which sales staff do not have.
    await expect(uploadStageFile(prisma, seller, id, file())).rejects.toThrow("permission");
    const { documentId } = await uploadStageFile(prisma, director, id, file());

    await expect(completeStage(prisma, seller, id, details)).rejects.toThrow("Only a director");
    await expect(completeStage(prisma, director, id, { ...details, feeReference: "" })).rejects.toThrow("search fee");
    await expect(completeStage(prisma, director, id, { ...details, directorsMatch: false })).rejects.toThrow("must match");
    await completeStage(prisma, director, id, details);
    expect(await stage("Company check")).toMatchObject({ state: "DONE", reference: "PVT-TEST1" });

    // The identity papers: hidden from others, and never open to AI.
    expect((await dealChecklist(prisma, seller, dealId))!.stages.find((row) => row.id === id)).toMatchObject({ files: [], hiddenFiles: 1 });
    expect((await searchDocuments(prisma, seller, { query: "Directors" })).results).toHaveLength(0);
    await expect(setApprovedForAi(prisma, director, documentId, true)).rejects.toThrow("Confidential");
  });
});

describe("payment stages", () => {
  it("waits for the deposit, then for payment in full", async () => {
    await updatePlaybook(prisma, director, (await playbook("Large project")).id, { companyCheckAbove: null });
    await start();
    for (const name of ["Enquiry", "Proposal"]) await finish(name);
    await uploadStageFile(prisma, director, (await stage("Agreement")).id, file("agreement.pdf"));
    await finish("Agreement");
    await expect(finish("Payment before work")).rejects.toThrow("Mark the deal as won");

    await moveOpportunity(prisma, seller, dealId, { stage: "WON" });
    const [approval] = await listApprovals(prisma, "PENDING");
    await decideApproval(prisma, finance, approval!.id, { approved: true });
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { opportunityId: dealId } });
    const bankAccountId = (await prisma.account.findFirstOrThrow({ where: { isCash: true } })).id;
    const pay = (amount: string) => recordPayment(prisma, finance, { invoiceId: invoice.id, amount, date: new Date(), bankAccountId });
    const half = invoice.total.div(2).toDecimalPlaces(2);

    await pay(half.minus(1).toFixed(2));
    await expect(finish("Payment before work")).rejects.toThrow("at least 50%");
    await pay("1.00");
    await finish("Payment before work");
    for (const name of ["Discovery", "Delivery"]) await finish(name);
    await expect(finish("Handover")).rejects.toThrow("at least 100%");
    await pay(invoice.total.minus(half).toFixed(2));
    await finish("Handover");
  });
});
