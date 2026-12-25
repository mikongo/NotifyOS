import { z } from "zod";
import { renderPptx } from "@services/letterhead";
import { secured } from "@/lib/server/api";
import { attachment } from "@/lib/server/download";

const line = (max: number) => z.string().trim().min(1).max(max);
const body = z.object({
  title: line(150),
  subtitle: line(200).optional(),
  slides: z.array(z.object({ title: line(150), bullets: z.array(line(300)).max(8).optional() })).min(1).max(60),
}).strict();

/** The slide format agents will fill: they supply the words, this supplies the look. */
export const POST = secured({ permission: "documents.write", body, rateLimit: { limit: 30, windowSeconds: 3600 } }, async ({ body }) => {
  const name = body.title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "slides";
  return attachment(await renderPptx(body), `${name}.pptx`, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
});
