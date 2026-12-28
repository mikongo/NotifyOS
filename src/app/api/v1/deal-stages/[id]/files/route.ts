import { uploadStageFile } from "@services/playbooks";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { readUpload } from "@/lib/server/uploads";

// sales.write lets the route run; storing the file then needs documents.write, as any upload does.
export const POST = secured({ permission: "sales.write", status: 201, rateLimit: { limit: 60, windowSeconds: 600 } }, async ({ user, req, params }) => {
  const upload = await readUpload(req);
  return uploadStageFile(db, user, S.id.parse(params.id), { filename: upload.filename, bytes: upload.bytes, title: S.optionalText(200).parse(upload.text("title")) });
});
