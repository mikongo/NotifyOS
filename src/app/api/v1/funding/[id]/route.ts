import { getFunding } from "@services/fundraising";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "fundraising.read" }, ({ params }) => getFunding(db, S.id.parse(params.id)));
