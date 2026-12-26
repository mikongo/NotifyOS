import type { PrismaClient } from "@prisma/client";
import { downloadVersion, getDocument } from "./documents";
import { notFound } from "./errors";
import type { AuthUser } from "./rbac";

/**
 * What a document looks like on screen. Access and the audit entry are the same as for a download. Nothing here sends a
 * file anywhere else, and nothing from a file is ever run: Word pages are shown in a frame with scripts off, and the
 * rest is returned as plain text.
 */
export type DocumentView = { versionId: string; version: number; filename: string } & (
  | { kind: "pdf" | "image" }
  | { kind: "page"; html: string }
  | { kind: "text"; text: string; truncated: boolean }
  | { kind: "sheets"; sheets: { name: string; rows: string[][]; truncated: boolean }[] }
  | { kind: "slides"; slides: string[][] }
  | { kind: "unreadable" }
);

const MAX_TEXT = 200_000;
const MAX_ROWS = 500;
const MAX_COLUMNS = 50;
/** A small file can unpack into an enormous one, so anything bigger than this inside it is not opened. */
const MAX_UNPACKED = 20 * 1024 * 1024;

export async function viewDocument(db: PrismaClient, user: AuthUser, documentId: string, versionId?: string): Promise<DocumentView | null> {
  const document = await getDocument(db, user, documentId);
  const wanted = versionId ?? document.currentVersionId;
  const version = document.versions.find((item) => item.id === wanted);
  if (!version) {
    if (versionId) throw notFound("That version does not exist");
    return null;
  }
  const base = { versionId: version.id, version: version.version, filename: version.filename };
  const extension = version.filename.split(".").pop()!.toLowerCase();
  // The browser draws these itself, from the preview route.
  if (extension === "pdf") return { ...base, kind: "pdf" };
  if (["png", "jpg", "jpeg"].includes(extension)) return { ...base, kind: "image" };

  const { content } = await downloadVersion(db, user, documentId, version.id, "document.view");
  try {
    if (extension === "docx") return { ...base, kind: "page", html: await wordPage(content) };
    if (extension === "xlsx") return { ...base, kind: "sheets", sheets: await spreadsheet(content) };
    if (extension === "pptx") return { ...base, kind: "slides", slides: await slides(content) };
    const text = new TextDecoder().decode(content);
    return { ...base, kind: "text", text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT };
  } catch (error) {
    console.error("Could not show a document:", error instanceof Error ? error.name : "unknown");
    return { ...base, kind: "unreadable" };
  }
}

async function wordPage(bytes: Uint8Array) {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
  // Scripts are off in the frame; this also stops the page fetching anything from outside.
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{font:15px/1.6 system-ui,sans-serif;margin:24px;color:#111;background:#fff;overflow-wrap:break-word}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 8px}</style>${value}`;
}

async function open(bytes: Uint8Array) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(bytes);
  return async (name: string) => {
    const entry = zip.file(name);
    if (!entry) return "";
    const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
    if (size > MAX_UNPACKED) throw new Error("Too large to show");
    return entry.async("string");
  };
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
  if (name[0] !== "#") return ENTITIES[name] ?? whole;
  const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
/** The text of every <tag> in a piece of XML, joined. */
const textOf = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, "g"))].map((match) => decode(match[1])).join("");
const attribute = (tag: string, name: string) => decode(tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? "");
/** A → 0, B → 1, AA → 26. */
const column = (reference: string) => [...reference.replace(/\d+$/, "")].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;

/** Cells as the file stores them: a date appears as its serial number, and a formula as its last saved result. */
async function spreadsheet(bytes: Uint8Array) {
  const read = await open(bytes);
  const shared = [...(await read("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => textOf(match[1], "t"));
  const targets = new Map([...(await read("xl/_rels/workbook.xml.rels")).matchAll(/<Relationship\s[^>]*>/g)].map(([tag]) => [attribute(tag, "Id"), attribute(tag, "Target")]));
  const listed = [...(await read("xl/workbook.xml")).matchAll(/<sheet\s[^>]*>/g)].slice(0, 20);
  return Promise.all(listed.map(async ([tag]) => {
    const target = targets.get(attribute(tag, "r:id")) ?? "";
    const xml = await read(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    const found = [...xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)];
    const rows = found.slice(0, MAX_ROWS).map((row) => {
      const cells: string[] = [];
      for (const [, attributes, inner = ""] of row[1].matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const reference = attribute(attributes ?? "", "r");
        const index = reference ? column(reference) : cells.length;
        if (index < 0 || index >= MAX_COLUMNS) continue;
        const type = attribute(attributes ?? "", "t");
        const value = type === "inlineStr" ? textOf(inner, "t") : textOf(inner, "v");
        while (cells.length < index) cells.push("");
        cells[index] = type === "s" ? shared[Number(value)] ?? "" : value;
      }
      return cells;
    });
    return { name: attribute(tag, "name"), rows, truncated: found.length > MAX_ROWS };
  }));
}

/** The words on each slide. Pictures and layout are only in the downloaded file. */
async function slides(bytes: Uint8Array) {
  const read = await open(bytes);
  const result: string[][] = [];
  for (let number = 1; number <= 200; number++) {
    const xml = await read(`ppt/slides/slide${number}.xml`);
    if (!xml) break;
    result.push([...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map((match) => textOf(match[1], "a:t")).filter((line) => line.trim()));
  }
  return result;
}
