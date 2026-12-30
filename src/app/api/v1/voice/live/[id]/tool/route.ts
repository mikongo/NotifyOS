import { z } from "zod";
import * as S from "@services/schemas";
import { liveTool } from "@services/sekani-live";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ name: z.string().min(1).max(80), arguments: z.string().max(20_000) }).strict();

// Asking a specialist agent can take a while.
export const maxDuration = 300;

// The tool is run as this person, with the same checks as a typed request.
export const POST = secured({ permission: "agents.use", body, rateLimit: { limit: 60, windowSeconds: 60, name: "voice.tool" } }, ({ user, body, params }) => liveTool(db, user, S.id.parse(params.id), body));
