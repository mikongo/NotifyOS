import { z } from "zod";
import * as S from "@services/schemas";
import { saveLiveTurn } from "@services/sekani-live";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const tokens = z.number().int().min(0).max(1_000_000);
const body = z.object({
  you: z.string().max(8000).optional(),
  sekani: z.string().max(8000).optional(),
  usage: z.object({ textIn: tokens, audioIn: tokens, cachedTextIn: tokens, cachedAudioIn: tokens, textOut: tokens, audioOut: tokens }).strict().optional(),
  ended: z.boolean().optional(),
}).strict();

export const POST = secured({ permission: "agents.use", body, rateLimit: { limit: 120, windowSeconds: 60, name: "voice.turn" } }, async ({ user, body, params }) => ({ stop: await saveLiveTurn(db, user, S.id.parse(params.id), body) }));
