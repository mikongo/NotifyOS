import type { AddressAs } from "@prisma/client";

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

/** Told to every agent, because whichever one answers speaks as Sekani. */
export function addressLine(person: { addressAs: AddressAs | null; name: string | null }) {
  if (person.addressAs === "SIR" || person.addressAs === "MISS") return `Address this person as "${addressWord(person)}", once or twice in a reply, not in every sentence.`;
  const name = firstNameOf(person.name);
  return `${name ? `Address this person as ${JSON.stringify(name)}.` : "Do not use a name or title for this person."} Do not call them sir or miss: they have not asked for it. Never guess anyone's gender from a name.`;
}
