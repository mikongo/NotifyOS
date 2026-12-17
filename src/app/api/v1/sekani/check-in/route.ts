import { sekaniCheckIn } from "@services/sekani";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const dynamic = "force-dynamic";

// Read from the database only, with no model call, so opening Sekani costs nothing.
export const GET = secured({ permission: "agents.use" }, ({ user }) => sekaniCheckIn(db, user));
