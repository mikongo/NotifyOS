import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { renderPdf, renderPptx } from "../../packages/services/src/letterhead";
import { textBlocks } from "../../packages/services/src/printables";

async function read(pdf: Buffer) {
  const { text, totalPages } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: false });
  return { pages: totalPages, text: text as string[] };
}

describe("letterhead documents", () => {
  it("puts the letterhead and page number on every page, and repeats the table header", async () => {
    const pdf = await renderPdf({
      title: "Invoice", reference: "Invoice T-1", details: [["Invoice no.", "T-1"]],
      blocks: [{ type: "table", columns: [{ label: "Description", width: 1 }], rows: Array.from({ length: 60 }, (_, i) => [`Line ${i + 1}`]) }],
    });
    const { pages, text } = await read(pdf);
    expect(pages).toBeGreaterThan(1);
    for (const [index, page] of text.entries()) {
      expect(page).toContain("www.notify-labs.com");
      expect(page).toContain("Description");
      expect(page).toContain(`Page ${index + 1} of ${pages}`);
    }
    expect(text[0]).toContain("INVOICE");
    expect(text.join(" ")).not.toContain("notifyai.org");
  });

  it("reads headings and bullets from proposal text", () => {
    expect(textBlocks("# Scope\nFirst line\nsecond line\n\n- one\n- two")).toEqual([
      { type: "heading", text: "Scope" },
      { type: "text", text: "First line\nsecond line" },
      { type: "bullets", items: ["one", "two"] },
    ]);
  });

  it("makes a PowerPoint file", async () => {
    const deck = await renderPptx({ title: "Deck", slides: [{ title: "One", bullets: ["Point"] }] });
    expect(deck.subarray(0, 2).toString()).toBe("PK");
  });
});
