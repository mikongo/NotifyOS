import { publicMedia } from "@services/social";
import { publicRoute } from "@/lib/server/api";
import { db } from "@/lib/server/db";

/** Instagram fetches an approved picture here. The signed, short-lived token is the only way in. */
export const GET = publicRoute({ bucket: "social-media", rateLimit: { limit: 120, windowSeconds: 900 } }, async ({ params }) => {
  const file = await publicMedia(db, params.token);
  return new Response(new Uint8Array(file.content), { headers: { "content-type": file.mimeType, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
});
