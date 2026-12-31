import type { PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { notFound } from "./errors";
import { notify } from "./notifications";
import type { AuthUser } from "./rbac";
import { databaseReady } from "./readiness";

/**
 * Notices attacks on Notify OS, tells the people who read the audit log, and blocks an address where that is safe.
 * Written rules only: no model, no cost, and nothing an attacker writes is kept or shown.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type Rule = { /** Times in one hour before it counts as an attack. */ limit: number; blocks: boolean; what: string };
export const ATTACKS = {
  "password-guessing": { limit: 20, blocks: true, what: "repeated wrong passwords from one address" },
  "scanning": { limit: 5, blocks: true, what: "someone looking for weak spots, such as password files" },
  "invite-guessing": { limit: 10, blocks: true, what: "repeated wrong invitation links from one address" },
  // Only reported. A payment provider or our own scheduler may be behind these, and blocking it could lose a payment.
  "bad-key": { limit: 10, blocks: false, what: "messages with a wrong key or signature" },
  "cross-site": { limit: 5, blocks: false, what: "another website trying to act as a signed-in person" },
  "spread-guessing": { limit: 1, blocks: false, what: "wrong passwords from many addresses at once" },
} satisfies Record<string, Rule>;
export type AttackKind = keyof typeof ATTACKS;

/** Wrong passwords in one hour, over every address, that look like one attack from many places. */
const SPREAD_LIMIT = 60;
const MAX_ALERTS_AN_HOUR = 5;
const TRUSTED_DAYS = 14;
const KEEP_DAYS = 90;

/** Read at most every 15 seconds on each server, so a flood of requests does not become a flood of queries. */
let blocked: { at: number; until: Map<string, number> } | null = null;
export function forgetBlocks() { blocked = null; }

export async function isBlocked(db: PrismaClient, ip: string, now = Date.now()) {
  if (!blocked || now - blocked.at > 15_000) {
    const rows = await databaseReady(db, "safety") ? await db.blockedAddress.findMany({ where: { until: { gt: new Date(now) } }, take: 5000 }) : [];
    blocked = { at: now, until: new Map(rows.map((row) => [row.ip, row.until.getTime()])) };
  }
  return (blocked.until.get(ip) ?? 0) > now;
}

/** Someone on the team signed in from here lately, so blocking it could lock out a whole office. */
async function isTrusted(db: PrismaClient, ip: string, now: Date) {
  return await db.auditLog.count({ where: { action: "auth.login", createdAt: { gte: new Date(now.getTime() - TRUSTED_DAYS * DAY) }, meta: { path: ["ip"], equals: ip } } }) > 0;
}

async function count(db: PrismaClient, kind: AttackKind, ip: string, now: Date) {
  const hour = new Date(Math.floor(now.getTime() / HOUR) * HOUR);
  const key = `${kind}:${ip}:${hour.toISOString().slice(0, 13)}`;
  return db.securityEvent.upsert({ where: { key }, update: { count: { increment: 1 }, lastAt: now }, create: { key, kind, ip, count: 1, firstAt: now, lastAt: now } });
}

async function tell(db: PrismaClient, key: string, title: string, body: string, now: Date) {
  if (await db.securityEvent.count({ where: { alertedAt: { gte: new Date(now.getTime() - HOUR) } } }) >= MAX_ALERTS_AN_HOUR) return;
  // Claimed first, so one attack is reported once an hour however fast it comes.
  const claimed = await db.securityEvent.updateMany({ where: { key, alertedAt: null }, data: { alertedAt: now } });
  if (claimed.count !== 1) return;
  const readers = await db.user.findMany({ where: { status: "ACTIVE", roles: { some: { role: { permissions: { some: { permission: { key: { in: ["*", "audit.read"] } } } } } } } }, select: { id: true } });
  for (const { id } of readers) await notify(db, { userId: id, title, body, href: "/admin/audit" });
}

/** Never throws: failing to note an attack must not change the answer someone gets. */
export async function recordAttack(db: PrismaClient, kind: AttackKind, ip: string, now = new Date()) {
  try {
    if (!await databaseReady(db, "safety")) return;
    const rule: Rule = ATTACKS[kind];
    const event = await count(db, kind, ip, now);
    if (event.count >= rule.limit) {
      if (rule.blocks && ip !== "unknown" && !await isTrusted(db, ip, now)) {
        const before = await db.blockedAddress.findUnique({ where: { ip } });
        if (!before || before.until <= now) {
          // Back within a day of the last block: a whole day this time.
          const hours = before && now.getTime() - before.until.getTime() < DAY ? 24 : 1;
          await db.blockedAddress.upsert({ where: { ip }, update: { kind, until: new Date(now.getTime() + hours * HOUR), createdAt: now }, create: { ip, kind, until: new Date(now.getTime() + hours * HOUR), createdAt: now } });
          await audit(db, { actorId: null, action: "security.block", entity: "BlockedAddress", entityId: null, meta: { ip, kind, hours } });
          forgetBlocks();
        }
        await tell(db, event.key, "Attack blocked", `I noticed ${rule.what} and blocked it.`, now);
      } else await tell(db, event.key, "Possible attack", `I noticed ${rule.what}. It was refused, but not blocked. Please take a look.`, now);
    }
    if (kind === "password-guessing") {
      const all = await db.securityEvent.aggregate({ where: { kind, lastAt: { gte: new Date(now.getTime() - HOUR) } }, _sum: { count: true }, _count: true });
      if (all._count > 1 && (all._sum.count ?? 0) >= SPREAD_LIMIT) await recordAttack(db, "spread-guessing", "several", now);
    }
  } catch (error) {
    console.error("Could not record a possible attack:", error instanceof Error ? error.name : "unknown");
  }
}

/** What the audit page and Sekani show. Null before the database update. */
export async function securityOverview(db: PrismaClient, now = new Date()) {
  if (!await databaseReady(db, "safety")) return null;
  const [blocks, events, reportedToday] = await Promise.all([
    db.blockedAddress.findMany({ where: { until: { gt: now } }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.securityEvent.findMany({ where: { alertedAt: { not: null }, lastAt: { gte: new Date(now.getTime() - 7 * DAY) } }, orderBy: { lastAt: "desc" }, take: 20 }),
    db.securityEvent.count({ where: { alertedAt: { gte: new Date(now.getTime() - DAY) } } }),
  ]);
  const what = (kind: string) => (ATTACKS as Record<string, Rule>)[kind]?.what ?? kind;
  return {
    blocks: blocks.map(({ ip, kind, until }) => ({ ip, until, what: what(kind) })),
    events: events.map(({ key, kind, ip, count: times, lastAt }) => ({ key, ip, times, lastAt, what: what(kind) })),
    reportedToday,
  };
}

export async function unblockAddress(db: PrismaClient, actor: AuthUser, ip: string) {
  await db.$transaction(async (tx) => {
    const { count: removed } = await tx.blockedAddress.deleteMany({ where: { ip } });
    if (!removed) throw notFound("That address is not blocked");
    // Starts counting afresh, or the next wrong password would block it again.
    await tx.securityEvent.updateMany({ where: { ip, lastAt: { gte: new Date(Date.now() - HOUR) } }, data: { count: 0 } });
    await audit(tx, { actorId: actor.id, action: "security.unblock", entity: "BlockedAddress", entityId: null, meta: { ip } });
  });
  forgetBlocks();
}

export async function clearOldSecurityEvents(db: PrismaClient, now = new Date()) {
  if (!await databaseReady(db, "safety")) return;
  const before = new Date(now.getTime() - KEEP_DAYS * DAY);
  await db.securityEvent.deleteMany({ where: { lastAt: { lt: before } } });
  await db.blockedAddress.deleteMany({ where: { until: { lt: before } } });
}
