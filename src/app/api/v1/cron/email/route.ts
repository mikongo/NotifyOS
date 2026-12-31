import { checkInbox } from "@services/email-inbox";
import { publicRoute } from "@/lib/server/api";
import { requireCronSecret } from "@/lib/server/cron";
import { db } from "@/lib/server/db";
import { pushAfterResponse } from "@/lib/server/push";

export const maxDuration = 300;

/** For a scheduler that can call every few minutes, such as a cPanel cron job, so email is read while nobody is here. */
export const GET = publicRoute({ bucket: "cron-email", watch: "bad-key", rateLimit: { limit: 30, windowSeconds: 900 } }, async ({ req }) => {
  requireCronSecret(req);
  pushAfterResponse();
  return checkInbox(db);
});
