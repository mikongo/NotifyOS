import { refreshConfig } from "@services/integration-config";
import * as S from "@services/schemas";
import { postToInstagram, refreshInstagramToken } from "@services/social";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const maxDuration = 300;

export const POST = secured({ permission: "marketing.approve" }, async ({ user, params }) => {
  await refreshConfig(db);
  // Renews the sign-in when it is within 30 days of ending. A failure here shows up in the post itself.
  await refreshInstagramToken(db).catch(() => undefined);
  return postToInstagram(db, user, S.id.parse(params.id));
});
