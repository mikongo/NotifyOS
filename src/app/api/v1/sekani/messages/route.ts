import { listSekaniMessages } from "@services/sekani-monitor";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const dynamic = "force-dynamic";

// Open to everyone signed in, because Sekani can have a message for someone whose role has no agents.
export const GET = secured({ permission: "authenticated" }, ({ user }) => listSekaniMessages(db, user.id));
