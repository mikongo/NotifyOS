import { reviseContent } from "@services/marketing-revision";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// The agent can take a minute or two.
export const maxDuration = 300;

export const POST = secured({ permission: "agents.use", rateLimit: { limit: 20, windowSeconds: 60 } }, ({ user, params }) =>
  reviseContent(db, user, S.id.parse(params.id)));
