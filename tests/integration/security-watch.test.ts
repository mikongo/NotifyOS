import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { authenticateCredentials, hashPassword, loadSessionUser } from "../../packages/services/src/identity";
import { businessPulse } from "../../packages/services/src/sekani-monitor";
import { ATTACKS, clearOldSecurityEvents, forgetBlocks, isBlocked, recordAttack, securityOverview, unblockAddress } from "../../packages/services/src/security-watch";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const BAD = "203.0.113.9";
const OFFICE = "198.51.100.7";
const PASSWORD = "a long test passphrase 42";
let adminId = "", memberId = "";
const times = async (count: number, act: () => Promise<unknown>) => { for (let i = 0; i < count; i++) await act(); };
const alerts = (userId: string) => prisma.notification.findMany({ where: { userId, href: "/admin/audit" } });
const signIn = (ip: string, password: string, email = "member@example.test") => authenticateCredentials(prisma, { email, password, ip });

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  forgetBlocks();
  adminId = (await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id;
  memberId = (await makeUser(prisma, "member@example.test", ["TEAM_MEMBER"], { passwordHash: await hashPassword(PASSWORD) })).id;
});

describe("guessing passwords", () => {
  it("blocks the address, tells only the people who read the audit log, and refuses even the right password", async () => {
    let guess = 0;
    await times(ATTACKS["password-guessing"].limit, () => signIn(BAD, "wrong", `person${guess++}@example.test`).catch(() => undefined));
    expect(await isBlocked(prisma, BAD)).toBe(true);
    await expect(signIn(BAD, PASSWORD)).rejects.toMatchObject({ code: "rate_limited" });
    await expect(signIn(OFFICE, PASSWORD)).resolves.toMatchObject({ id: memberId });
    const [told, ...more] = await alerts(adminId);
    expect(told.title).toBe("Attack blocked");
    expect(told.body).not.toContain(BAD);
    expect([more, await alerts(memberId)]).toEqual([[], []]);
    expect(await prisma.auditLog.count({ where: { action: "security.block" } })).toBe(1);
  });

  it("never blocks an address the team signs in from, but still reports it", async () => {
    await signIn(OFFICE, PASSWORD);
    await times(ATTACKS["password-guessing"].limit, () => recordAttack(prisma, "password-guessing", OFFICE));
    expect(await isBlocked(prisma, OFFICE)).toBe(false);
    await expect(signIn(OFFICE, PASSWORD)).resolves.toMatchObject({ id: memberId });
    expect((await alerts(adminId)).map((alert) => alert.title)).toEqual(["Possible attack"]);
  });

  it("notices one attack coming from many addresses", async () => {
    for (let i = 1; i <= 6; i++) await times(10, () => recordAttack(prisma, "password-guessing", `203.0.113.${i}`));
    expect((await alerts(adminId)).map((alert) => alert.body)).toEqual([expect.stringContaining("many addresses at once")]);
    expect(await prisma.blockedAddress.count()).toBe(0);
  });
});

describe("blocks", () => {
  it("end after an hour, and last a day if the address comes back", async () => {
    const start = new Date("2027-01-04T08:00:00Z");
    const later = (hours: number) => new Date(start.getTime() + hours * 3_600_000);
    await times(5, () => recordAttack(prisma, "scanning", BAD, start));
    expect([await isBlocked(prisma, BAD, start.getTime()), await isBlocked(prisma, BAD, later(1.5).getTime())]).toEqual([true, false]);
    await times(5, () => recordAttack(prisma, "scanning", BAD, later(2)));
    expect([await isBlocked(prisma, BAD, later(3.5).getTime()), await isBlocked(prisma, BAD, later(27).getTime())]).toEqual([true, false]);
  });

  it("are never placed on a payment provider or our own scheduler", async () => {
    await times(50, () => recordAttack(prisma, "bad-key", BAD));
    expect(await isBlocked(prisma, BAD)).toBe(false);
    expect(await alerts(adminId)).toHaveLength(1);
  });

  it("can be lifted by an admin, and one more mistake does not bring it back", async () => {
    const admin = (await loadSessionUser(prisma, adminId, 0))!;
    await times(5, () => recordAttack(prisma, "scanning", BAD));
    await unblockAddress(prisma, admin, BAD);
    expect(await isBlocked(prisma, BAD)).toBe(false);
    await recordAttack(prisma, "scanning", BAD);
    expect(await isBlocked(prisma, BAD)).toBe(false);
    await expect(unblockAddress(prisma, admin, BAD)).rejects.toMatchObject({ status: 404 });
  });
});

it("sends at most five reports an hour, however many attacks there are", async () => {
  for (let i = 1; i <= 9; i++) await times(5, () => recordAttack(prisma, "scanning", `192.0.2.${i}`));
  expect(await alerts(adminId)).toHaveLength(5);
  expect(await prisma.blockedAddress.count()).toBe(9);
});

it("lets Sekani tell an admin, and nobody else", async () => {
  await times(5, () => recordAttack(prisma, "scanning", BAD));
  const area = async (id: string) => (await businessPulse(prisma, (await loadSessionUser(prisma, id, 0))!)).areas.find((item) => item.key === "security");
  expect(await area(adminId)).toMatchObject({ status: "behind", detail: "1 attack noticed in the last day, 1 address blocked now" });
  expect(await area(memberId)).toBeUndefined();
  expect((await securityOverview(prisma))!.blocks).toMatchObject([{ ip: BAD }]);
});

it("forgets old records", async () => {
  await recordAttack(prisma, "scanning", BAD, new Date(Date.now() - 100 * 86_400_000));
  await recordAttack(prisma, "scanning", OFFICE);
  await clearOldSecurityEvents(prisma);
  expect((await prisma.securityEvent.findMany()).map((event) => event.ip)).toEqual([OFFICE]);
});
