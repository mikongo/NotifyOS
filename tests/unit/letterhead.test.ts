import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { renderPdf, renderPptx } from "../../packages/services/src/letterhead";
import { textBlocks } from "../../packages/services/src/printables";

async function read(pdf: Buffer) {
  const { text, totalPages } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: false });
  return { pages: totalPages, text: text as string[] };
}

describe("letterhead documents", () => {
  it("puts the letterhead on the first page only, with a page number and table header on every page", async () => {
    const pdf = await renderPdf({
      title: "Invoice", reference: "Invoice T-1", details: [["Invoice no.", "T-1"]],
      blocks: [{ type: "table", columns: [{ label: "Description", width: 1 }], rows: Array.from({ length: 60 }, (_, i) => [`Line ${i + 1}`]) }],
    });
    const { pages, text } = await read(pdf);
    expect(pages).toBeGreaterThan(1);
    for (const [index, page] of text.entries()) {
      expect(page.includes("www.notify-labs.com")).toBe(index === 0);
      expect(page).toContain("Description");
      expect(page).toContain(`Page ${index + 1} of ${pages}`);
    }
    expect(text[0]).toContain("INVOICE");
    expect(text[0]).toContain("P.O. Box 23785-00100");
    expect(text.join(" ")).not.toContain("notifyai.org");
  });

  it("uses Georgia without putting Microsoft's font in the file", async () => {
    const spec = { title: "Proposal", reference: "Proposal T-2", details: [] as [string, string][], blocks: [{ type: "text" as const, text: "Café “Mambo” – KES 1,000.00" }] };
    const pdf = await renderPdf(spec);
    const raw = pdf.toString("latin1");
    expect(raw).toContain("/BaseFont /Georgia");
    expect(raw).toContain("/BaseFont /Georgia,Bold");
    expect(raw).not.toMatch(/FontFile|Gelasio/);
    expect((await read(pdf)).text[0]).toContain("Café “Mambo” – KES 1,000.00");
    // Without Georgia, a second width for the dash (code 173) stretches it across the next digit of an invoice number.
    for (const [, list] of raw.matchAll(/\/Widths \[([^\]]+)\]/g)) {
      const widths = list!.trim().split(/\s+/);
      expect(widths).toHaveLength(224);
      expect(widths[173 - 32]).toBe(widths[45 - 32]);
    }
    // A letter Georgia cannot be asked for by name still prints, in the free font.
    const other = await renderPdf({ ...spec, blocks: [{ type: "text", text: "Łukasz" }] });
    expect(other.toString("latin1")).toMatch(/FontFile/);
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
