import { z } from "zod";
import { MAX_SPEECH_CHARS, speakText } from "@services/openai";
import { secured } from "@/lib/server/api";

const body = z.object({ text: z.string().trim().min(1).max(MAX_SPEECH_CHARS) });

export const POST = secured({ permission: "agents.use", body, rateLimit: { limit: 120, windowSeconds: 60, name: "voice.speak" } }, async ({ body }) => {
  const audio = await speakText(body.text);
  return new Response(audio as BodyInit, { headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" } });
});
