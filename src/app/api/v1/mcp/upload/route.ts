import { z } from "zod";
import { AppError } from "@services/errors";
import { MARKETING_AGENT_KEYS } from "@services/marketing-agent-keys";
import { MAX_UPLOAD_BYTES, saveAgentDocument } from "@services/marketing-mcp";
import { marketingAgentsFromKey } from "@services/marketing-team";
import { publicRoute } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({
  agent: z.enum(MARKETING_AGENT_KEYS), campaignId: z.string().uuid(), title: z.string().trim().min(1).max(200), filename: z.string().trim().min(1).max(200),
  kind: z.enum(["research", "plan", "design", "report"]).default("design"),
});

/**
 * Lets the marketing agents send a file, such as a PNG design, as the request body. A model cannot reliably write a
 * picture out as base64 in a tool call. Takes the same key as the MCP server and does the same as save_document.
 */
export const POST = publicRoute({ bucket: "mcp-upload", watch: "bad-key", rateLimit: { limit: 30, windowSeconds: 60 }, status: 201 }, async ({ req }) => {
  const user = await marketingAgentsFromKey(db, req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? null);
  const details = query.parse(Object.fromEntries(req.nextUrl.searchParams));
  const tooLarge = new AppError("too_large", 413, "Files can be at most 4 MB");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES) throw tooLarge;
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0) throw new AppError("bad_request", 400, "Send the file as the request body");
  if (bytes.length > MAX_UPLOAD_BYTES) throw tooLarge;
  return saveAgentDocument(db, user, { ...details, bytes });
});
