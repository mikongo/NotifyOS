import { createHash, timingSafeEqual } from "node:crypto";
import { fundraisingDailyCheck, weeklySearch } from "@services/fundraising-planning";
import { AppError } from "@services/errors";
import { refreshConfig } from "@services/integration-config";
import { refreshInstagramToken } from "@services/social";
import { publicRoute } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const maxDuration = 300;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Called once a day by the scheduler in vercel.json, which sends CRON_SECRET. Without that secret it never runs. */
export const GET = publicRoute({ bucket: "cron-fundraising", rateLimit: { limit: 10, windowSeconds: 900 } }, async ({ req }) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) throw new AppError("unauthenticated", 401, "Not allowed");
  await refreshConfig(db);
  // The one daily job on Vercel, so the Instagram sign-in is renewed here too.
  await refreshInstagramToken(db).catch(() => console.warn("[cron] The Instagram sign-in could not be renewed"));
  const check = await fundraisingDailyCheck(db);
  return { ...check, search: await weeklySearch(db) };
});
