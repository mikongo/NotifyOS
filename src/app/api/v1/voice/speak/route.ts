import { z } from "zod";
import { assertWithinDailyCap, recordSpend } from "@services/ai-spend";
import { MAX_SPEECH_CHARS, READ_ALOUD_MODEL, speakText } from "@services/openai";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ text: z.string().trim().min(1).max(MAX_SPEECH_CHARS) });

export const POST = secured({ permission: "agents.use", body, rateLimit: { limit: 120, windowSeconds: 60, name: "voice.speak" } }, async ({ body }) => {
  await assertWithinDailyCap(db);
  let cost = "0";
  const audio = await speakText(body.text, undefined, undefined, (usd) => { cost = usd; }).finally(() => recordSpend(db, "read-aloud", READ_ALOUD_MODEL, cost));
  return new Response(audio as BodyInit, { headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" } });
});
