import { z } from "zod";
import { setAutopilot } from "@services/fundraising-planning";
import { setTeamPaused } from "@services/team-board";
import { requirePermission, secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PUT = secured({ permission: "agents.use", body: z.object({ paused: z.boolean(), autopilot: z.boolean().optional() }).strict() }, async ({ user, body, params }) => {
  const team = z.enum(["marketing", "fundraising"]).parse(params.team);
  requirePermission(user, `${team}.write`);
  await setTeamPaused(db, user, team, body.paused);
  if (body.autopilot !== undefined && team === "fundraising") await setAutopilot(db, user, body.autopilot);
  return { team, paused: body.paused };
});
