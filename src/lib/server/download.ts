import { renderPdf } from "@services/letterhead";
import type { Printable } from "@services/printables";

export function attachment(content: Buffer, filename: string, type: string) {
  return new Response(new Uint8Array(content), {
    headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" },
  });
}

export async function pdfDownload({ filename, spec }: Printable) {
  return attachment(await renderPdf(spec), `${filename}.pdf`, "application/pdf");
}
