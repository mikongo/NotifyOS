import { checkInbox } from "@services/email-inbox";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const maxDuration = 300;

/** "Check now". Someone else's check that is still running is left to finish. */
export const POST = secured({ permission: "email.read", rateLimit: { limit: 10, windowSeconds: 600, name: "email-check" } }, () => checkInbox(db, { force: true }));
