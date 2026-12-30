import { z } from "zod";
import { removeDevice } from "@services/push";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const DELETE = secured({ permission: "authenticated", status: 204 }, ({ user, params }) => removeDevice(db, user.id, z.uuid().parse(params.id)));
