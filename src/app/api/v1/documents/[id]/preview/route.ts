import { z } from "zod";
import { downloadVersion } from "@services/documents";
import { AppError } from "@services/errors";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ version: S.id.optional() });
/** Only what a browser draws itself without touching this site. SVG and HTML are deliberately not here. */
const SHOWN = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

export const GET = secured({ permission: "documents.read", query }, async ({ user, query, params }) => {
  const file = await downloadVersion(db, user, S.id.parse(params.id), query.version, "document.view");
  if (!SHOWN.has(file.mimeType)) throw new AppError("unsupported_media_type", 415, "Only images and PDFs can be shown here. Download the file instead");
  return new Response(new Uint8Array(file.content), {
    headers: { "Content-Type": file.mimeType, "Content-Disposition": "inline", "Cache-Control": "private, no-store" },
  });
});
