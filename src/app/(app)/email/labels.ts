import type { EmailPriority, EmailTopic } from "@prisma/client";

export const PRIORITY: Record<EmailPriority, { title: string; hint: string }> = {
  URGENT: { title: "Urgent", hint: "Someone should act within about two days." },
  NEEDS_REPLY: { title: "Needs a reply", hint: "A person is waiting for an answer." },
  UNSORTED: { title: "Not sorted yet", hint: "Waiting to be sorted, or kept away from the AI because it may hold private details." },
  INFO: { title: "For information", hint: "Worth knowing. No answer needed." },
  IGNORE: { title: "Can be ignored", hint: "Advertising and newsletters." },
};
export const TOPIC: Record<EmailTopic, string> = { APPLICATION: "Application", LEAD: "Possible lead", CLIENT: "Client", FINANCE: "Finance", OTHER: "Other" };

export const when = (value: Date) => value.toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
