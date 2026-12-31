import type { NextRequest } from "next/server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { marketingMcpServer } from "@services/marketing-mcp";
import { marketingAgentsFromKey } from "@services/marketing-team";
import { publicRoute } from "@/lib/server/api";
import { db } from "@/lib/server/db";

/**
 * The marketing agents' MCP server. Public in that it needs no session: every call must carry the agents' key, and the
 * user's status and roles are read again each time. Nothing is kept between calls.
 */
async function serve({ req }: { req: NextRequest }) {
  const user = await marketingAgentsFromKey(db, req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? null);
  return createMcpHandler(() => marketingMcpServer(db, user), { responseMode: "json", maxRequestBodySize: 4_500_000 }).fetch(req);
}

const options = { bucket: "mcp", watch: "bad-key" as const, rateLimit: { limit: 120, windowSeconds: 60 } };
export const GET = publicRoute(options, serve);
export const POST = publicRoute(options, serve);
export const DELETE = publicRoute(options, serve);
