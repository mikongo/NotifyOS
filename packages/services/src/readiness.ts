import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "./errors";

/**
 * Some features can go live before their migration has been run on the live database. Until then their screens open
 * empty with a notice, saving is refused, and nothing else is affected. They switch on by themselves once the
 * migration has run. New columns on tables that already existed are marked @ignore in schema.prisma and reached only
 * through the helpers that check here, because Prisma would otherwise ask for them in every query.
 */
const NEEDS = {
  activity: ["UserSession.id", "User.leadsDepartments"],
  hr: ["ChecklistItem.id", "Asset.id", "AssetAssignment.id"],
  playbooks: ["Playbook.id", "DealPlaybook.id", "DealStage.id", "DealStageFile.stageId", "Document.confidential"],
  sekani: ["SekaniMessage.dedupeKey", "User.addressAs"],
  fundraising: ["FundingOpportunity.amountSought", "FundingOpportunity.reviewOn", "FundingDraft.documentIds"],
  push: ["PushDevice.serverKey", "PushDelivery.claimedAt"],
  email: ["InboxEmail.sortAttempts", "EmailDraft.version"],
  safety: ["AiSpend.costUsd", "SecurityEvent.count", "BlockedAddress.until"],
} as const;
export type Feature = keyof typeof NEEDS;

const ALL = [...new Set(Object.values(NEEDS).flat())] as string[];
const RECHECK_MS = 30_000;
let found = new Set<string>();
let checkedAt = 0;

/** What exists is remembered for good; what is missing is looked for again every 30 seconds. */
export async function databaseReady(db: PrismaClient | Prisma.TransactionClient, feature: Feature, now = Date.now()) {
  const ready = () => NEEDS[feature].every((name) => found.has(name));
  if (ready()) return true;
  if (now - checkedAt < RECHECK_MS) return false;
  const rows = await db.$queryRaw<{ name: string }[]>`
    SELECT c.relname::text || '.' || a.attname::text AS "name"
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = to_regnamespace(current_schema()::text) AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
      AND c.relname::text || '.' || a.attname::text = ANY(${ALL}::text[])`;
  found = new Set(rows.map((row) => row.name));
  checkedAt = now;
  return ready();
}

/** For tests, which change the database underneath. */
export function forgetReadiness() {
  found = new Set();
  checkedAt = 0;
}

export const databaseUpdateNeeded = () => new AppError("database_update_needed", 503, "This feature is ready but is waiting for the database update. Nothing was saved");

export async function requireDatabase(db: PrismaClient | Prisma.TransactionClient, feature: Feature) {
  if (!await databaseReady(db, feature)) throw databaseUpdateNeeded();
}
