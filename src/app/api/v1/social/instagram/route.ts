import { z } from "zod";
import { refreshConfig } from "@services/integration-config";
import { connectInstagram, disconnectInstagram, instagramConnectUrl } from "@services/social";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

/** Where to send the person to sign in to Instagram. */
export const GET = secured({ permission: "integrations.manage" }, async ({ user }) => {
  await refreshConfig(db, true);
  return { url: instagramConnectUrl(user) };
});

export const POST = secured({ permission: "integrations.manage", body: z.object({ code: z.string().min(1).max(1000), state: z.string().min(1).max(300) }).strict() }, async ({ user, body }) => {
  await refreshConfig(db, true);
  return connectInstagram(db, user, body);
});

export const DELETE = secured({ permission: "integrations.manage" }, async ({ user }) => {
  await disconnectInstagram(db, user);
  return { disconnected: true };
});
