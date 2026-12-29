import type { PrismaClient } from "@prisma/client";
import { databaseReady } from "./readiness";
import { dueSlot, monitorSettings } from "./sekani-monitor";
import { emitWorkflow } from "./workflow-events";
import { executeRun } from "./workflows";

/**
 * Runs the check that is due, if there is one. Called by the worker, by the scheduler on Vercel, and whenever someone has
 * the Sekani page open, so a missed timer is caught up. The run's key and its claim mean it happens once, whoever calls.
 */
export async function runDueSekaniCheck(db: PrismaClient, now = new Date()) {
  // The run is not recorded either, so today's check still happens if the database is updated in time.
  if (!await databaseReady(db, "sekani")) return { ran: false as const };
  const due = dueSlot(await monitorSettings(db), now);
  if (!due) return { ran: false as const };
  const key = `sekani_check:${due.day}:${due.slot}`;
  const find = () => db.workflowRun.findUnique({ where: { dedupeKey: key }, select: { id: true, status: true } });
  let run = await find();
  if (!run) {
    await emitWorkflow(db, { type: "sekani_check", key, payload: due });
    run = await find();
  }
  if (!run || !["QUEUED", "DISPATCHED", "RETRYING"].includes(run.status)) return { ran: false as const };
  const outcome = await executeRun(db, run.id, { now });
  return { ran: outcome.status === "SUCCEEDED", slot: due.slot, status: outcome.status };
}
