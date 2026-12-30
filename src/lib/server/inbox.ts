import { after } from "next/server";
import { checkInbox } from "@services/email-inbox";
import { sendPushNotifications } from "@services/push";
import { db } from "./db";

/** Looks for new email once the response has gone. It does nothing when the last look was only minutes ago. */
export function checkInboxAfterResponse() {
  after(async () => {
    const failed = (error: unknown) => console.warn(`[email] Not checked: ${error instanceof Error ? error.name : "unknown error"}`);
    const result = await checkInbox(db).catch(failed);
    if (result && result.sorted > 0) await sendPushNotifications(db).catch(failed);
  });
}
