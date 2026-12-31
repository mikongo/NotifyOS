import { FORM_BODY_LIMIT, handleGoogleForm } from "@services/google-form";
import { publicRoute, webhookBody } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// Public by necessity. The signature is the authentication, and it is checked over the raw bytes before anything is read.
export const POST = publicRoute({ bucket: "webhook-google-form", watch: "bad-key", rateLimit: { limit: 120, windowSeconds: 60 } }, async ({ req }) => (
  handleGoogleForm(db, await webhookBody(req, FORM_BODY_LIMIT), req.headers.get("x-notify-signature"))
));
