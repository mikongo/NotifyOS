/**
 * Users that stand for software, not people. They are never signed in to: no password, reset, invitation or Google.
 * ".invalid" can never receive mail or belong to a Google account.
 */
export const MARKETING_AGENTS_EMAIL = "marketing-agents@notify.invalid";

export const FUNDRAISING_AGENTS_EMAIL = "fundraising-agents@notify.invalid";

export const isServiceAccount = (email: string) => email === MARKETING_AGENTS_EMAIL || email === FUNDRAISING_AGENTS_EMAIL;
