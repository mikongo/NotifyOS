import { z } from "zod";
import { setTeamPaused } from "@services/team-board";
import { requirePermission, secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PUT = secured({ permission: "agents.use", body: z.object({ paused: z.boolean() }).strict() }, async ({ user, body, params }) => {
  const team = z.enum(["marketing", "fundraising"]).parse(params.team);
  requirePermission(user, `${team}.write`);
  await setTeamPaused(db, user, team, body.paused);
  return { team, paused: body.paused };
});
