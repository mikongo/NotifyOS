import { testMarketingAccess } from "@services/marketing-team";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "integrations.manage" }, () => testMarketingAccess(db));
