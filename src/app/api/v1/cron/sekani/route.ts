import { runDueSekaniCheck } from "@services/sekani-schedule";
import { publicRoute } from "@/lib/server/api";
import { requireCronSecret } from "@/lib/server/cron";
import { db } from "@/lib/server/db";
import { checkInboxAfterResponse } from "@/lib/server/inbox";
import { pushAfterResponse } from "@/lib/server/push";

export const maxDuration = 300;

/** Called three times a day by the scheduler in vercel.json. It runs whichever check is due, once. */
export const GET = publicRoute({ bucket: "cron-sekani", watch: "bad-key", rateLimit: { limit: 20, windowSeconds: 900 } }, async ({ req }) => {
  requireCronSecret(req);
  // Also catches anything an interrupted request left unsent.
  pushAfterResponse();
  checkInboxAfterResponse();
  return runDueSekaniCheck(db);
});
