import { z } from "zod";
import { saveFundingProfile } from "@services/fundraising";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ profile: z.string().max(20000), evidence: z.string().max(20000) }).strict();

export const PUT = secured({ permission: "fundraising.write", body }, async ({ user, body }) => {
  await saveFundingProfile(db, user, body);
  return { saved: true };
});
