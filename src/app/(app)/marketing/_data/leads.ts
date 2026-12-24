import { listLeads } from "@services/crm";
import { db } from "@/lib/server/db";
import { ranges, summariseLeads } from "./summary";

/** Reads through the existing lead list, newest first, until it is past the period before this one. */
export async function getLeadSummary(days: number) {
  const now = new Date();
  const oldest = ranges(days, now).previous.from;
  const leads = [];
  for (let page = 1; ; page++) {
    const result = await listLeads(db, { page });
    leads.push(...result.items);
    const last = result.items.at(-1);
    if (!last || last.createdAt < oldest || page * result.pageSize >= result.total) break;
  }
  return summariseLeads(leads, days, now);
}
