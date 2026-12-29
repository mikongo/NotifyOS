import { createHash, timingSafeEqual } from "node:crypto";
import { AppError } from "@services/errors";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** The scheduler in vercel.json sends CRON_SECRET. Without that secret set, nothing gets in. */
export function requireCronSecret(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) throw new AppError("unauthenticated", 401, "Not allowed");
}
