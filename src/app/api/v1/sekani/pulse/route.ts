import { businessPulse } from "@services/sekani-monitor";
import { runDueSekaniCheck } from "@services/sekani-schedule";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const dynamic = "force-dynamic";

/** Counted from saved records, with no model call. An open page also catches up a check whose timer was missed. */
export const GET = secured({ permission: "agents.use", rateLimit: { limit: 60, windowSeconds: 60 } }, async ({ user }) => {
  await runDueSekaniCheck(db).catch((error: Error) => console.error("The Sekani check could not run:", error.name));
  return businessPulse(db, user);
});
