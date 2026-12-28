import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { audit, type Db } from "./audit";
import { AppError, conflict, notFound } from "./errors";
import { loadSessionUser } from "./identity";
import { FUNDRAISING_AGENTS_EMAIL, MARKETING_AGENTS_EMAIL } from "./service-accounts";
import { hasPermission, type AuthUser } from "./rbac";

/**
 * The marketing agents run outside Notify OS and sign what they do with one key. It acts as a real user with the
 * MARKETING role, so the usual permission checks and audit log apply. Only a hash of the key is stored.
 */

const KEY_SETTING = "marketingAgents.key";
const FOLDER_SETTING = "marketingAgents.folderUrl";
/** Last-used is written at most this often, so a busy agent does not write on every call. */
const USED_EVERY_MS = 60_000;

type StoredKey = { hash: string; createdAt: string; lastUsedAt: string | null };

const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

async function storedKey(db: PrismaClient): Promise<StoredKey | null> {
  const row = await db.companySetting.findUnique({ where: { key: KEY_SETTING } });
  return row ? (JSON.parse(row.value) as StoredKey) : null;
}

const SERVICE = {
  marketing: { email: MARKETING_AGENTS_EMAIL, name: "Marketing agents", role: "MARKETING" },
  fundraising: { email: FUNDRAISING_AGENTS_EMAIL, name: "Fundraising agents", role: "FUNDRAISING" },
} as const;
type Service = keyof typeof SERVICE;

const agentsUser = (db: PrismaClient, service: Service = "marketing") => db.user.findUnique({ where: { email: SERVICE[service].email }, select: { id: true, status: true, sessionVersion: true } });

export async function marketingAgentsStatus(db: PrismaClient) {
  const [key, user, folderUrl] = await Promise.all([storedKey(db), agentsUser(db), marketingFolderUrl(db)]);
  return { on: !!key, createdAt: key?.createdAt ?? null, lastUsedAt: key?.lastUsedAt ?? null, suspended: user?.status === "SUSPENDED", folderUrl };
}

async function ensureAgentsUser(db: Db, service: Service = "marketing") {
  const { email, name, role: roleName } = SERVICE[service];
  const role = await db.role.findUnique({ where: { name: roleName }, select: { id: true } });
  if (!role) throw conflict(`The ${roleName} role does not exist yet. Run the database seed first.`);
  await db.user.upsert({
    where: { email },
    update: {},
    // No password, and no email is ever sent to it.
    create: { email, name, status: "ACTIVE", emailNotifications: false, roles: { create: { roleId: role.id } } },
  });
}

/** The user a team's work is saved as, for agents running inside Notify OS. Suspending it stops them. */
async function acting(db: PrismaClient, service: Service) {
  await ensureAgentsUser(db, service);
  const row = await agentsUser(db, service);
  const user = row && (await loadSessionUser(db, row.id, row.sessionVersion));
  if (!user) throw conflict(`The ${SERVICE[service].name} user is suspended, so the agents cannot save anything`);
  return user;
}

export const actingAgentsUser = (db: PrismaClient) => acting(db, "marketing");
export const actingFundraisingUser = (db: PrismaClient) => acting(db, "fundraising");

/** Makes the first key, or replaces the current one, which stops working at once. The key is returned only here. */
export async function makeMarketingKey(db: PrismaClient, actor: AuthUser) {
  const key = `nmk_${randomBytes(32).toString("base64url")}`;
  await db.$transaction(async (tx) => {
    await ensureAgentsUser(tx);
    const replacing = !!(await tx.companySetting.findUnique({ where: { key: KEY_SETTING } }));
    const value = JSON.stringify({ hash: hashKey(key), createdAt: new Date().toISOString(), lastUsedAt: null } satisfies StoredKey);
    await tx.companySetting.upsert({ where: { key: KEY_SETTING }, update: { value }, create: { key: KEY_SETTING, value } });
    await audit(tx, { actorId: actor.id, action: replacing ? "marketing_agents.key_replace" : "marketing_agents.key_create", entity: "CompanySetting", entityId: KEY_SETTING });
  });
  return { key };
}

export async function turnOffMarketingKey(db: PrismaClient, actor: AuthUser) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.companySetting.deleteMany({ where: { key: KEY_SETTING } });
    if (count === 0) throw notFound("The key is already off");
    await audit(tx, { actorId: actor.id, action: "marketing_agents.key_off", entity: "CompanySetting", entityId: KEY_SETTING });
  });
}

/** The user a key acts as, with status and roles read now. A wrong key and a suspended user get the same answer. */
export async function marketingAgentsFromKey(db: PrismaClient, key: string | null) {
  const refused = new AppError("unauthenticated", 401, "That key is not accepted");
  const stored = await storedKey(db);
  if (!key || !stored || !timingSafeEqual(Buffer.from(hashKey(key)), Buffer.from(stored.hash))) throw refused;
  const row = await agentsUser(db);
  const user = row && (await loadSessionUser(db, row.id, row.sessionVersion));
  if (!user) throw refused;
  if (!stored.lastUsedAt || Date.now() - Date.parse(stored.lastUsedAt) > USED_EVERY_MS) {
    // Only if the key is still the one just checked, so this cannot bring back a replaced or turned-off key.
    await db.companySetting.updateMany({ where: { key: KEY_SETTING, value: JSON.stringify(stored) }, data: { value: JSON.stringify({ ...stored, lastUsedAt: new Date().toISOString() }) } });
  }
  return user;
}

/** Checks that access is on. It cannot check a particular key, because only its hash is kept. */
export async function testMarketingAccess(db: PrismaClient) {
  const fail = (message: string) => ({ ok: false, message });
  if (!(await storedKey(db))) return fail("The key is off. Make one first.");
  const row = await agentsUser(db);
  const user = row && (await loadSessionUser(db, row.id, row.sessionVersion));
  if (!user) return fail("The Marketing agents user is suspended or missing, so its key is refused.");
  if (!hasPermission(user, "marketing.write")) return fail("The Marketing agents user no longer has the MARKETING role.");
  const active = await db.campaign.count({ where: { status: "ACTIVE" } });
  return { ok: true, message: `Access is on. The agents can see ${active} active ${active === 1 ? "campaign" : "campaigns"}.` };
}

// ---- Where the team keeps large files --------------------------------------------------------------------------

export async function marketingFolderUrl(db: PrismaClient) {
  return (await db.companySetting.findUnique({ where: { key: FOLDER_SETTING } }))?.value ?? null;
}

export async function setMarketingFolderUrl(db: PrismaClient, actor: AuthUser, url: string | null) {
  await db.$transaction(async (tx) => {
    if (url) await tx.companySetting.upsert({ where: { key: FOLDER_SETTING }, update: { value: url }, create: { key: FOLDER_SETTING, value: url } });
    else await tx.companySetting.deleteMany({ where: { key: FOLDER_SETTING } });
    await audit(tx, { actorId: actor.id, action: "marketing_agents.folder_update", entity: "CompanySetting", entityId: FOLDER_SETTING });
  });
}
