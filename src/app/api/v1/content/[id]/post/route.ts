import { refreshConfig } from "@services/integration-config";
import * as S from "@services/schemas";
import { postToInstagram } from "@services/social";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const maxDuration = 300;

export const POST = secured({ permission: "marketing.approve" }, async ({ user, params }) => {
  await refreshConfig(db);
  return postToInstagram(db, user, S.id.parse(params.id));
});
