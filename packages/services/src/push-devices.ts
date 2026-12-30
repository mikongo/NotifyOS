import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { databaseReady } from "./readiness";

/** Forgetting devices, kept apart from push.ts so sign-in code does not load the sending library. */

type Db = PrismaClient | Prisma.TransactionClient;

export const endpointHash = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex");

/** For suspension. Works inside the caller's transaction, and does nothing until the tables exist. */
export async function removeAllDevices(db: Db, userId: string) {
  if (await databaseReady(db, "push")) await db.pushDevice.deleteMany({ where: { userId } });
}

/** For signing out: only the device that sign-in was using. */
export async function removeSessionDevices(db: Db, userId: string, sessionId: string) {
  if (await databaseReady(db, "push")) await db.pushDevice.deleteMany({ where: { userId, sessionId } });
}
