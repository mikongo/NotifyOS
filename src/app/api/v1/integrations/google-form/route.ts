import { googleFormStatus, makeGoogleFormKey, turnOffGoogleForm } from "@services/google-form";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const permission = "integrations.manage" as const;

export const GET = secured({ permission }, () => googleFormStatus(db));

/** The only time the key is ever sent to anyone. */
export const POST = secured({ permission, status: 201, rateLimit: { limit: 10, windowSeconds: 600 } }, ({ user }) => makeGoogleFormKey(db, user));

export const DELETE = secured({ permission, status: 204 }, ({ user }) => turnOffGoogleForm(db, user));
