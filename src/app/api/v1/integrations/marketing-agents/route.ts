import { z } from "zod";
import { makeMarketingKey, marketingAgentsStatus, setMarketingFolderUrl, turnOffMarketingKey } from "@services/marketing-team";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const permission = "integrations.manage" as const;

export const GET = secured({ permission }, () => marketingAgentsStatus(db));

/** The only time the key is ever sent to anyone. */
export const POST = secured({ permission, status: 201, rateLimit: { limit: 10, windowSeconds: 600 } }, ({ user }) => makeMarketingKey(db, user));

export const PUT = secured({ permission, body: z.object(S.marketingFolderFields), status: 204 }, ({ user, body }) => setMarketingFolderUrl(db, user, body.folderUrl));

export const DELETE = secured({ permission, status: 204 }, ({ user }) => turnOffMarketingKey(db, user));
