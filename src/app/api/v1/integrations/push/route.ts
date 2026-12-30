import { makePushKeys, pushStatus, turnOffPush } from "@services/push";
import { conflict } from "@services/errors";
import { configSource } from "@services/integration-config";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const permission = "integrations.manage" as const;

export const GET = secured({ permission }, () => pushStatus(db));

/** Makes the key, or replaces it. The private key is saved encrypted and never returned, not even here. */
export const POST = secured({ permission, status: 201, rateLimit: { limit: 10, windowSeconds: 600 } }, async ({ user }) => {
  if (configSource("VAPID_PRIVATE_KEY") === "environment") throw conflict("This key is set on the server, so it has to be changed there");
  return makePushKeys(db, user);
});

export const DELETE = secured({ permission, status: 204 }, ({ user }) => turnOffPush(db, user));
