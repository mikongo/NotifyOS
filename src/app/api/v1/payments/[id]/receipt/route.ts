import { receiptDocument } from "@services/printables";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { pdfDownload } from "@/lib/server/download";

export const GET = secured({ permission: "finance.read" }, async ({ params }) => pdfDownload(await receiptDocument(db, S.id.parse(params.id))));
