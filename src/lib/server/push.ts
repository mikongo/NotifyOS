import { after } from "next/server";
import { sendPushNotifications } from "@services/push";
import { db } from "./db";

/** Runs once the response has gone, so phones never slow a request down. On Vercel the function is kept alive for it. */
export function pushAfterResponse(isNeeded: () => boolean = () => true) {
  after(async () => {
    if (!isNeeded()) return;
    await sendPushNotifications(db).catch((error: unknown) => console.warn(`[push] Not sent: ${error instanceof Error ? error.name : "unknown error"}`));
  });
}
