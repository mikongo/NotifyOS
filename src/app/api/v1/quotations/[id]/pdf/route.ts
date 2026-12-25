import { quotationDocument } from "@services/printables";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { pdfDownload } from "@/lib/server/download";

export const GET = secured({ permission: "sales.read" }, async ({ params }) => pdfDownload(await quotationDocument(db, S.id.parse(params.id))));
