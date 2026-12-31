import { notFound } from "@services/errors";
import { publicRoute } from "@/lib/server/api";

// next.config.ts sends addresses here that this app never had, such as /.env. Only someone scanning for weak spots asks.
export const GET = publicRoute({ bucket: "decoy", rateLimit: { limit: 30, windowSeconds: 60 }, watch: "scanning" }, async () => { throw notFound("Not found"); });
export const POST = publicRoute({ bucket: "decoy", rateLimit: { limit: 30, windowSeconds: 60 }, watch: "scanning" }, async () => { throw notFound("Not found"); });
