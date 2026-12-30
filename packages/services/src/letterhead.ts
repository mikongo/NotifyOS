// The company letterhead, and the two formats drawn on it: a PDF document and a PowerPoint deck.
// The letterhead itself is on the first page only.
// Body text is 12px, headings 16px and the title 22px, all in black.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import PptxGenJS from "pptxgenjs";
import { LETTERHEAD } from "./company-contact";

export { LETTERHEAD };

/** CSS pixels to PDF points. */
const px = (value: number) => value * 0.75;
const TEXT = px(12), HEADING = px(16), TITLE = px(22);
const BLACK = "#000000", RULE = "#123c43", LINE = "#9aa9ab";
const MARGIN = 45, TOP = 150, NEXT_TOP = 45, BOTTOM = 70;

const logoPath = () => path.join(process.cwd(), "assets", "letterhead-logo.jpeg");

/**
 * Georgia is licensed by Microsoft, so its files are never in this repository. Gelasio is a free font with the same
 * letter widths: it lays the page out, and nameGeorgia then asks the reader's own computer for Georgia.
 * Set DOCUMENT_FONT_DIR to a folder holding georgia.ttf and georgiab.ttf, under a licence, to put Georgia in the file.
 */
function fonts() {
  const own = process.env.DOCUMENT_FONT_DIR;
  if (own && existsSync(path.join(own, "georgia.ttf"))) return { regular: path.join(own, "georgia.ttf"), bold: path.join(own, "georgiab.ttf"), own: true };
  const dir = path.join(process.cwd(), "node_modules", "@fontsource", "gelasio", "files");
  return { regular: path.join(dir, "gelasio-latin-400-normal.woff"), bold: path.join(dir, "gelasio-latin-700-normal.woff"), own: false };
}

/** The characters a PDF can ask for by name, and their codes. Codes 128 to 159 are written out, as Node reads them wrongly. */
const CODES_128 = "€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ";
const winAnsiLetter = (code: number) => (code >= 128 && code < 160 ? CODES_128[code - 128]! : String.fromCharCode(code));
// PDF gives the dash, space and bullet a second code. A reader without Georgia stretches them unless both widths agree.
const widthLetter = (code: number) => (code === 173 ? "-" : code === 160 ? " " : code === 127 || winAnsiLetter(code) === "\0" ? "•" : winAnsiLetter(code));
const WIN_ANSI = new Map(Array.from({ length: 224 }, (_, i) => [winAnsiLetter(i + 32), i + 32]));
const onlyWinAnsi = (value: unknown): boolean =>
  typeof value === "string" ? [...value].every((letter) => letter === "\n" || letter === "\r" || letter === "\t" || WIN_ANSI.has(letter))
    : value && typeof value === "object" ? Object.values(value).every(onlyWinAnsi) : true;

type LoadedFont = {
  document: { ref(data: object): { end(): void } };
  font: { glyphForCodePoint(code: number): { advanceWidth: number }; bbox: { minX: number; minY: number; maxX: number; maxY: number } };
  scale: number; ascender: number; descender: number; capHeight: number;
  dictionary: { data: object; end(): void };
  encode(text: string): [string[], { xAdvance: number; advanceWidth: number; xOffset: number; yOffset: number }[]];
  widthOfString(text: string, size: number): number;
  embed(): void;
};

/** Makes the font pdfkit has just loaded refer to Georgia by name, with no font file inside the PDF. */
function nameGeorgia(font: LoadedFont, bold: boolean) {
  const width = (letter: string) => font.font.glyphForCodePoint(letter.codePointAt(0)!).advanceWidth * font.scale;
  const letters = (text: string) => [...text].map((letter) => (WIN_ANSI.has(letter) ? letter : " "));
  font.widthOfString = (text, size) => (letters(text).reduce((sum, letter) => sum + width(letter), 0) * size) / 1000;
  font.encode = (text) => [
    letters(text).map((letter) => WIN_ANSI.get(letter)!.toString(16)),
    letters(text).map((letter) => ({ xAdvance: width(letter), advanceWidth: width(letter), xOffset: 0, yOffset: 0 })),
  ];
  font.embed = () => {
    const name = bold ? "Georgia,Bold" : "Georgia";
    const { minX, minY, maxX, maxY } = font.font.bbox;
    const descriptor = font.document.ref({
      Type: "FontDescriptor", FontName: name, Flags: 34, // serif, ordinary letters
      FontBBox: [minX, minY, maxX, maxY].map((value) => value * font.scale), ItalicAngle: 0,
      Ascent: font.ascender, Descent: font.descender, CapHeight: font.capHeight, StemV: bold ? 140 : 80, FontWeight: bold ? 700 : 400,
    });
    descriptor.end();
    font.dictionary.data = {
      Type: "Font", Subtype: "TrueType", BaseFont: name, Encoding: "WinAnsiEncoding", FirstChar: 32, LastChar: 255,
      Widths: Array.from({ length: 224 }, (_, i) => width(widthLetter(i + 32))), FontDescriptor: descriptor,
    };
    font.dictionary.end();
  };
}

export type Column = { label: string; width: number; align?: "left" | "right" };
export type Block =
  | { type: "heading"; text: string }
  | { type: "text"; text: string }
  | { type: "bullets"; items: string[] }
  /** Widths are shares of the page; `bold` lists row numbers to set in bold. */
  | { type: "table"; columns: Column[]; rows: string[][]; bold?: number[] }
  /** Label and amount pairs against the right margin. */
  | { type: "totals"; rows: [string, string][] };
export type DocumentSpec = {
  title: string;
  /** Printed in the footer of every page, such as "Invoice INV-0001". */
  reference: string;
  to?: { heading: string; lines: string[] };
  details: [string, string][];
  blocks: Block[];
};

export function renderPdf(spec: DocumentSpec): Promise<Buffer> {
  const font = fonts();
  const doc = new PDFDocument({ size: "A4", margins: { top: TOP, bottom: BOTTOM, left: MARGIN, right: MARGIN }, bufferPages: true, font: font.regular, info: { Title: spec.reference, Author: "Notify Labs" } });
  doc.registerFont("regular", font.regular).registerFont("bold", font.bold);
  // Only the first page leaves room for the letterhead.
  doc.options.margins = { top: NEXT_TOP, bottom: BOTTOM, left: MARGIN, right: MARGIN };
  // A name with a letter outside Western European ones keeps the free font inside the file.
  if (!font.own && onlyWinAnsi(spec)) {
    for (const name of ["regular", "bold"] as const) nameGeorgia((doc.font(name) as unknown as { _font: LoadedFont })._font, name === "bold");
  }
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const width = doc.page.width - MARGIN * 2;
  const room = (height: number) => {
    if (doc.y + height <= doc.page.height - BOTTOM) return false;
    doc.addPage();
    return true;
  };
  const style = (name: "regular" | "bold", size = TEXT) => doc.font(name).fontSize(size).fillColor(BLACK);

  style("bold", TITLE).text(spec.title.toUpperCase(), MARGIN, TOP, { width, align: "center" });
  doc.moveDown(0.8);

  // Who it is for on the left, its number and dates on the right.
  const start = doc.y;
  let left = start;
  if (spec.to) {
    style("bold").text(spec.to.heading, MARGIN, start, { width: width * 0.52 });
    style("regular").text(spec.to.lines.filter(Boolean).join("\n"), { width: width * 0.52 });
    left = doc.y;
  }
  let y = start;
  for (const [label, value] of spec.details) {
    style("bold").text(`${label}:`, MARGIN + width * 0.55, y, { width: width * 0.2 });
    style("regular").text(value, MARGIN + width * 0.75, y, { width: width * 0.25, align: "right" });
    y = doc.y;
  }
  doc.y = y;
  doc.y = Math.max(left, doc.y) + 14;

  const table = (columns: Column[], rows: string[][], bold: number[] = []) => {
    const total = columns.reduce((sum, column) => sum + column.width, 0);
    const widths = columns.map((column) => (column.width / total) * width);
    const height = (cells: string[], name: "regular" | "bold") => {
      style(name);
      return Math.max(...cells.map((cell, i) => doc.heightOfString(cell || " ", { width: widths[i]! - 10 }))) + 10;
    };
    const row = (cells: string[], name: "regular" | "bold", h: number) => {
      const y = doc.y;
      let x = MARGIN;
      cells.forEach((cell, i) => {
        style(name).text(cell, x + 5, y + 5, { width: widths[i]! - 10, align: columns[i]!.align ?? "left" });
        x += widths[i]!;
      });
      doc.moveTo(MARGIN, y + h).lineTo(MARGIN + width, y + h).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.x = MARGIN;
      doc.y = y + h;
    };
    const labels = columns.map((column) => column.label);
    const header = () => row(labels, "bold", height(labels, "bold"));
    room(height(labels, "bold") + 30);
    header();
    rows.forEach((cells, index) => {
      const name = bold.includes(index) ? "bold" : "regular";
      const h = height(cells, name);
      if (room(h)) header();
      row(cells, name, h);
    });
    doc.y += 8;
  };

  for (const block of spec.blocks) {
    doc.x = MARGIN;
    if (block.type === "heading") {
      room(60);
      doc.moveDown(0.4);
      style("bold", HEADING).text(block.text, MARGIN, doc.y, { width });
      doc.moveDown(0.3);
    } else if (block.type === "text") {
      style("regular").text(block.text, MARGIN, doc.y, { width, lineGap: 2 });
      doc.moveDown(0.5);
    } else if (block.type === "bullets") {
      for (const item of block.items) {
        style("regular");
        room(doc.heightOfString(item, { width: width - 16 }));
        const y = doc.y;
        doc.text("•", MARGIN + 4, y, { lineBreak: false });
        doc.text(item, MARGIN + 16, y, { width: width - 16, lineGap: 2 });
      }
      doc.moveDown(0.5);
    } else if (block.type === "table") {
      table(block.columns, block.rows, block.bold);
    } else {
      room(block.rows.length * 20);
      block.rows.forEach(([label, amount], index) => {
        const y = doc.y;
        const last = index === block.rows.length - 1;
        if (last) doc.moveTo(MARGIN + width * 0.5, y).lineTo(MARGIN + width, y).lineWidth(1).strokeColor(RULE).stroke();
        style(last ? "bold" : "regular").text(label, MARGIN + width * 0.5, y + 5, { width: width * 0.22 });
        doc.text(amount, MARGIN + width * 0.72, y + 5, { width: width * 0.28 - 5, align: "right" });
        doc.y = y + 20;
      });
      doc.y += 8;
    }
  }

  // The letterhead goes on the first page. The page numbers go on last, once the number of pages is known.
  const pages = doc.bufferedPageRange();
  for (let index = 0; index < pages.count; index++) {
    doc.switchToPage(index);
    doc.page.margins.bottom = 0; // otherwise writing the footer would start another page
    if (index === 0) {
      doc.image(logoPath(), MARGIN - 8, 38, { width: 215 });
      const contactX = doc.page.width - MARGIN - 200;
      style("regular").text(`${LETTERHEAD.address}\n${LETTERHEAD.phones}\n${LETTERHEAD.email}`, contactX, 45, { width: 200, lineGap: 5 });
      doc.text(LETTERHEAD.website, contactX, doc.y, { width: 200, link: `https://${LETTERHEAD.website}` });
      const line = (y: number) => doc.moveTo(MARGIN - 20, y).lineTo(doc.page.width - MARGIN + 20, y).lineWidth(2.5).strokeColor(RULE).stroke();
      line(128);
      line(doc.page.height - 52);
    }
    style("regular").text(`${spec.reference} · Page ${index + 1} of ${pages.count}`, MARGIN, doc.page.height - 40, { width, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}

export type Slide = { title: string; bullets?: string[] };
export type Deck = { title: string; subtitle?: string; slides: Slide[] };

/** Slides are read from across a room, so their sizes are larger than a document's: 33, 24 and 18 points. */
export async function renderPptx(deck: Deck): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 inches
  pptx.title = deck.title;
  pptx.company = "Notify Labs";
  const logo = `image/jpeg;base64,${readFileSync(logoPath()).toString("base64")}`;
  const text = { fontFace: "Georgia", color: "000000" };
  pptx.defineSlideMaster({
    title: "LETTERHEAD",
    background: { color: "FFFFFF" },
    objects: [
      { image: { data: logo, x: 0.4, y: 0.25, w: 2.4, h: 0.84 } },
      { line: { x: 0.4, y: 6.85, w: 12.5, h: 0, line: { color: "123C43", width: 2 } } },
      { text: { text: LETTERHEAD.website, options: { ...text, x: 8.9, y: 6.95, w: 4, h: 0.4, fontSize: 12, align: "right" } } },
    ],
  });
  const cover = pptx.addSlide({ masterName: "LETTERHEAD" });
  cover.addText(deck.title, { ...text, x: 0.8, y: 2.4, w: 11.7, h: 1.6, fontSize: 33, bold: true, align: "center" });
  if (deck.subtitle) cover.addText(deck.subtitle, { ...text, x: 0.8, y: 4.1, w: 11.7, h: 0.8, fontSize: 18, align: "center" });
  for (const slide of deck.slides) {
    const page = pptx.addSlide({ masterName: "LETTERHEAD" });
    page.addText(slide.title, { ...text, x: 0.6, y: 1.3, w: 12.1, h: 0.8, fontSize: 24, bold: true });
    if (slide.bullets?.length) {
      page.addText(slide.bullets.map((item) => ({ text: item, options: { bullet: true, breakLine: true } })),
        { ...text, x: 0.6, y: 2.2, w: 12.1, h: 4.4, fontSize: 18, valign: "top", fit: "shrink" });
    }
  }
  return (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
}
