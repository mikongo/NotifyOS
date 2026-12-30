/**
 * Users that stand for software, not people. They are never signed in to: no password, reset, invitation or Google.
 * ".invalid" can never receive mail or belong to a Google account.
 */
export const MARKETING_AGENTS_EMAIL = "marketing-agents@notify.invalid";

export const FUNDRAISING_AGENTS_EMAIL = "fundraising-agents@notify.invalid";

/** Shown as the author of what the public Google Form sends. It has no role. */
export const GOOGLE_FORM_EMAIL = "google-form@notify.invalid";

/** Whose name the sorting of the company mailbox runs under. It has no role. */
export const INBOX_AGENT_EMAIL = "inbox-agent@notify.invalid";

export const isServiceAccount = (email: string) => email === MARKETING_AGENTS_EMAIL || email === FUNDRAISING_AGENTS_EMAIL || email === GOOGLE_FORM_EMAIL || email === INBOX_AGENT_EMAIL;
