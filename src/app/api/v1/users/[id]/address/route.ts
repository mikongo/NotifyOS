import { z } from "zod";
import { setAddressFor } from "@services/preferences";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ addressAs: z.enum(["SIR", "MISS", "NAME"]).nullable() }).strict();

export const PUT = secured({ permission: "users.manage", body, status: 204 }, async ({ user, body, params }) => {
  await setAddressFor(db, user, z.string().uuid().parse(params.id), body.addressAs);
});
