import { z } from "zod";
import { runAgent } from "@services/agent-runner";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  message: z.string().trim().min(1, "Say what you need").max(4000),
  conversationId: z.string().uuid().optional(),
  source: z.enum(["CHAT", "VOICE"]).optional(),
  // Only the path, so Sekani knows what "this page" means. Never a full URL, which could carry a token.
  page: z.string().max(200).regex(/^\/[A-Za-z0-9/_-]*$/, "Send the page path only").optional(),
}).strict();

// A marketing agent reading and searching can take a few minutes.
export const maxDuration = 300;

// Each request can cost money, so this limit is deliberately low enough to catch a runaway script.
export const POST = secured({ permission: "agents.use", body, status: 201, rateLimit: { limit: 60, windowSeconds: 60 } }, ({ user, body, params }) =>
  runAgent(db, user, { agentKey: params.key, message: body.message, conversationId: body.conversationId, source: body.source, page: body.page }));
