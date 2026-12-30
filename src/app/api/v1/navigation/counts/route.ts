import { navCounts } from "@services/nav-counts";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const dynamic = "force-dynamic";

export const GET = secured({ permission: "authenticated" }, ({ user }) => navCounts(db, user));
