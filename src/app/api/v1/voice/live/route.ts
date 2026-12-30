import { z } from "zod";
import { startLive } from "@services/sekani-live";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  /** The browser's WebRTC offer. */
  sdp: z.string().min(1).max(100_000).startsWith("v=0"),
  page: z.string().max(200).regex(/^\/[A-Za-z0-9/_-]*$/, "Send the page path only").optional(),
  conversationId: z.string().uuid().optional(),
}).strict();

export const POST = secured({ permission: "agents.use", body, status: 201, rateLimit: { limit: 20, windowSeconds: 60, name: "voice.live" } }, ({ user, body }) => startLive(db, user, body));
