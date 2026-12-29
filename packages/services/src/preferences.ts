import type { AddressAs, PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { notFound } from "./errors";
import type { AuthUser } from "./rbac";
import { saveAddress, savedAddress } from "./sekani-voice";

/** Each person's own settings. Every query is scoped to the caller. */
export async function getPreferences(db: PrismaClient, userId: string) {
  const [user, addressAs] = await Promise.all([db.user.findUniqueOrThrow({ where: { id: userId }, select: { emailNotifications: true } }), savedAddress(db, userId)]);
  return { ...user, addressAs };
}

/** Fields left out stay as they are. */
export async function setPreferences(db: PrismaClient, userId: string, input: { emailNotifications?: boolean; addressAs?: AddressAs | null }) {
  await db.$transaction(async (tx) => {
    if (input.addressAs !== undefined) await saveAddress(tx, userId, input.addressAs);
    if (input.emailNotifications !== undefined) await tx.user.update({ where: { id: userId }, data: { emailNotifications: input.emailNotifications } });
  });
  return getPreferences(db, userId);
}

/** An admin setting how Sekani addresses someone. The person can change it on their Account page. */
export async function setAddressFor(db: PrismaClient, actor: AuthUser, userId: string, addressAs: AddressAs | null) {
  if (!await db.user.findUnique({ where: { id: userId }, select: { id: true } })) throw notFound("User not found");
  await db.$transaction(async (tx) => {
    await saveAddress(tx, userId, addressAs);
    await audit(tx, { actorId: actor.id, action: "user.address_change", entity: "User", entityId: userId, meta: { addressAs } });
  });
}
