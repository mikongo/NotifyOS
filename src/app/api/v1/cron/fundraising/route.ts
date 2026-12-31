import { fundraisingDailyCheck, weeklySearch } from "@services/fundraising-planning";
import { refreshConfig } from "@services/integration-config";
import { refreshInstagramToken } from "@services/social";
import { publicRoute } from "@/lib/server/api";
import { requireCronSecret } from "@/lib/server/cron";
import { db } from "@/lib/server/db";
import { pushAfterResponse } from "@/lib/server/push";

export const maxDuration = 300;

/** Called once a day by the scheduler in vercel.json, which sends CRON_SECRET. Without that secret it never runs. */
export const GET = publicRoute({ bucket: "cron-fundraising", watch: "bad-key", rateLimit: { limit: 10, windowSeconds: 900 } }, async ({ req }) => {
  requireCronSecret(req);
  // Also catches anything an interrupted request left unsent.
  pushAfterResponse();
  await refreshConfig(db);
  // The one daily job on Vercel, so the Instagram sign-in is renewed here too.
  await refreshInstagramToken(db).catch(() => console.warn("[cron] The Instagram sign-in could not be renewed"));
  const check = await fundraisingDailyCheck(db);
  return { ...check, search: await weeklySearch(db) };
});
