import { z } from "zod";
import { REPORT_KINDS, reportDocument } from "@services/printables";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { pdfDownload } from "@/lib/server/download";

const query = z.object({ report: z.enum(REPORT_KINDS).default("pnl"), from: z.coerce.date().optional(), to: z.coerce.date().optional() });

export const GET = secured({ permission: "finance.read", query }, async ({ query }) => {
  const to = query.to ?? new Date();
  const from = query.from ?? new Date(Date.UTC(to.getUTCFullYear(), 0, 1));
  return pdfDownload(await reportDocument(db, query.report, { from, to }));
});
