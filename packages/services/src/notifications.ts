import { AsyncLocalStorage } from "node:async_hooks";
import type { PrismaClient } from "@prisma/client";
import type { Db } from "./audit";

// On globalThis because Next.js can load this module more than once in one process.
const shared = globalThis as typeof globalThis & { __notifyWatch?: AsyncLocalStorage<{ created: number }> };
const watch = (shared.__notifyWatch ??= new AsyncLocalStorage());

/** Runs `work` and counts what it notifies about, so the caller knows whether anything is waiting to go to phones. */
export const countingNotifications = <T>(counter: { created: number }, work: () => Promise<T>) => watch.run(counter, work);

/** Saves the notification only. Email and phones are sent later, outside the caller's transaction. */
export async function notify(db: Db, input: { userId: string; title: string; body?: string; href?: string }) {
  await db.notification.create({ data: input });
  const counter = watch.getStore();
  if (counter) counter.created += 1;
}

/** Marks one of the caller's own notifications as read and says where it leads. Null when it is not theirs. */
export async function openNotification(db: PrismaClient, userId: string, id: string) {
  const found = await db.notification.findFirst({ where: { id, userId }, select: { href: true } });
  if (!found) return null;
  await markNotificationsRead(db, userId, [id]);
  return { href: found.href ?? "/" };
}

/** Every query is scoped to the caller, so one user can never read or change another user's notifications. */
export async function listNotifications(db: PrismaClient, userId: string) {
  const [items, unread] = await Promise.all([
    db.notification.findMany({
      where: { userId }, orderBy: { createdAt: "desc" }, take: 30,
      select: { id: true, title: true, body: true, href: true, readAt: true, createdAt: true },
    }),
    db.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { items, unread };
}

/** Marks the given notifications as read, or all of them when no ids are given. */
export async function markNotificationsRead(db: PrismaClient, userId: string, ids?: string[]) {
  await db.notification.updateMany({
    where: { userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
}
