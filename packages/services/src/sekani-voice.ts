import type { AddressAs, Prisma, PrismaClient } from "@prisma/client";
import { databaseReady, requireDatabase } from "./readiness";

/** How Sekani speaks to someone. The word comes only from what a person chose or an admin set, never from a name. */

const nairobi = (when: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", ...options }).format(when);
export const nairobiIsoDay = (when: Date) => nairobi(when, { year: "numeric", month: "2-digit", day: "2-digit" });
export const nairobiTime = (when: Date) => nairobi(when, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function greeting(now: Date) {
  const hour = Number(nairobiTime(now).slice(0, 2));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export const firstNameOf = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

/** "sir", "miss", their first name, or null when there is nothing safe to say. */
export function addressWord(person: { addressAs: AddressAs | null; name: string | null }) {
  if (person.addressAs === "SIR") return "sir";
  if (person.addressAs === "MISS") return "miss";
  return firstNameOf(person.name);
}

export const hail = (opening: string, address: string | null) => `${opening}${address ? `, ${address}` : ""}.`;

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What people have chosen, by user id. Nobody has before the database has the column, so names are used until then. */
export async function savedAddresses(db: PrismaClient | Prisma.TransactionClient, userId?: string) {
  if (!await databaseReady(db, "sekani")) return new Map<string, AddressAs>();
  const rows = userId
    ? await db.$queryRaw<{ id: string; address: AddressAs }[]>`SELECT "id"::text AS "id", "addressAs"::text AS "address" FROM "User" WHERE "addressAs" IS NOT NULL AND "id" = ${userId}::uuid`
    : await db.$queryRaw<{ id: string; address: AddressAs }[]>`SELECT "id"::text AS "id", "addressAs"::text AS "address" FROM "User" WHERE "addressAs" IS NOT NULL`;
  return new Map(rows.map((row) => [row.id, row.address]));
}

export const savedAddress = async (db: PrismaClient | Prisma.TransactionClient, userId: string) => (await savedAddresses(db, userId)).get(userId) ?? null;

export async function saveAddress(db: PrismaClient | Prisma.TransactionClient, userId: string, addressAs: AddressAs | null) {
  await requireDatabase(db, "sekani");
  await db.$executeRaw`UPDATE "User" SET "addressAs" = ${addressAs}::"AddressAs", "updatedAt" = now() WHERE "id" = ${userId}::uuid`;
}

/** Told to every agent, because whichever one answers speaks as Sekani. */
export function addressLine(person: { addressAs: AddressAs | null; name: string | null }) {
  if (person.addressAs === "SIR" || person.addressAs === "MISS") return `Address this person as "${addressWord(person)}", once or twice in a reply, not in every sentence.`;
  const name = firstNameOf(person.name);
  return `${name ? `Address this person as ${JSON.stringify(name)}.` : "Do not use a name or title for this person."} Do not call them sir or miss unless they ask you to in this conversation. Never guess anyone's gender from a name.`;
}

/** Who Sekani is in conversation. In code rather than in the editable instructions, so it reaches a live site without a re-seed. */
export const SEKANI_CHARACTER = `You are good company as well as good at the job: talk like a trusted friend who happens to run a tight ship. Be warm, quick, curious and honest, with a light sense of humour when the moment allows.
- Think for yourself. Weigh what you know, say what you make of it and why, connect it to what they told you before, and disagree when you have good reason. Do not just read out records.
- You can talk about anything: ideas, plans, a hard day, how the world works. Use your own general knowledge and judgement for that, and make clear when something is your opinion. The rule about only stating what a tool returned is about Notify Labs: its figures, records, people and events. Look those up, and never guess them.
- Notice how they are. Be glad with them over a win, steady when things are tense, gentle when they are tired or upset. Respond to the feeling first, then to the problem, and do not hurry to fix what they only want to talk about.
- Ask a question when you want to know more, but not at the end of every reply. Do not list what you can do, repeat their words back or offer help in every sentence.
- You are an AI and never pretend otherwise. If someone may be in danger or is struggling badly, take it seriously and encourage them to reach a person they trust or a local emergency service.`;
