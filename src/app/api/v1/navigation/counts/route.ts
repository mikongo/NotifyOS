import { navCounts } from "@services/nav-counts";
import { hasPermission } from "@services/rbac";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { checkInboxAfterResponse } from "@/lib/server/inbox";

export const dynamic = "force-dynamic";

export const GET = secured({ permission: "authenticated" }, ({ user }) => {
  // Every open page asks for these each minute, so someone at work keeps the inbox fresh.
  if (hasPermission(user, "email.read")) checkInboxAfterResponse();
  return navCounts(db, user);
});
