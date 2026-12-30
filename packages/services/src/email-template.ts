import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { LETTERHEAD } from "./company-contact";
import { badRequest } from "./errors";
import type { AuthUser } from "./rbac";

/**
 * The look of every email Notify OS sends: the message, a sign-off, the company's details, and a picture at the bottom.
 * The picture travels inside the email, so it shows without the reader having to load anything.
 */
const KEY = "email.template";
export const MAX_PICTURE_BYTES = 400_000;
export const PICTURE_ID = "signature-picture";

export type EmailTemplate = {
  signOff: string;
  /** One per line under the sign-off. */
  details: string;
  picture: "logo" | "own" | "none";
  own: { type: "image/png" | "image/jpeg"; data: string } | null;
};

export const DEFAULT_TEMPLATE: EmailTemplate = {
  signOff: "Kind regards,",
  details: ["Notify Labs Limited", LETTERHEAD.address, LETTERHEAD.phones, `${LETTERHEAD.email} | ${LETTERHEAD.website}`].join("\n"),
  picture: "logo",
  own: null,
};

export async function emailTemplate(db: Pick<PrismaClient, "companySetting">): Promise<EmailTemplate> {
  const row = await db.companySetting.findUnique({ where: { key: KEY } });
  return row ? { ...DEFAULT_TEMPLATE, ...JSON.parse(row.value) as Partial<EmailTemplate> } : DEFAULT_TEMPLATE;
}

/** By the first bytes, never by the name or the type the browser claims. */
export function pictureType(bytes: Uint8Array) {
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)) return "image/png" as const;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg" as const;
  return null;
}

async function save(db: PrismaClient, actor: AuthUser, template: EmailTemplate, changed: string) {
  const value = JSON.stringify(template);
  await db.$transaction(async (tx) => {
    await tx.companySetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
    await audit(tx, { actorId: actor.id, action: "email.template", entity: "CompanySetting", entityId: null, meta: { changed } });
  });
}

export async function saveTemplateText(db: PrismaClient, actor: AuthUser, input: { signOff: string; details: string; picture: EmailTemplate["picture"] }) {
  const current = await emailTemplate(db);
  if (input.picture === "own" && !current.own) throw badRequest("Upload your picture first");
  await save(db, actor, { ...current, ...input }, "text");
}

export async function saveTemplatePicture(db: PrismaClient, actor: AuthUser, bytes: Uint8Array) {
  const type = pictureType(bytes);
  if (!type) throw badRequest("Use a PNG or JPEG picture");
  if (bytes.length > MAX_PICTURE_BYTES) throw badRequest("The picture can be at most 400 KB, so emails stay light");
  await save(db, actor, { ...await emailTemplate(db), picture: "own", own: { type, data: Buffer.from(bytes).toString("base64") } }, "picture");
}

/** The company's logo exactly as it is on the letterhead. */
const logo = () => {
  const file = path.join(process.cwd(), "assets", "letterhead-logo.jpeg");
  return existsSync(file) ? { type: "image/jpeg" as const, bytes: readFileSync(file) } : null;
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const lines = (text: string) => escapeHtml(text).replace(/\n/g, "<br>");
/** A bare web address becomes a link. The text is already escaped, so nothing in it can end the attribute. */
const linked = (html: string) => html.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" style="color:#0f766e">${url}</a>`);

export type EmailContent = {
  paragraphs: string[];
  action?: { label: string; url: string };
  /** Who is writing. Without a name the company signs. */
  sender?: string | null;
  quoted?: { heading: string; text: string };
};

export function renderEmail(content: EmailContent, template: EmailTemplate) {
  const { action, quoted } = content;
  const picture = template.picture === "own" && template.own ? { type: template.own.type, bytes: Buffer.from(template.own.data, "base64") } : template.picture === "none" ? null : logo();
  const signature = [template.signOff, content.sender, template.details].filter(Boolean).join("\n");
  const text = [
    ...content.paragraphs, ...(action ? [`${action.label}: ${action.url}`] : []), signature,
    ...(quoted ? [`${quoted.heading}\n${quoted.text.split("\n").map((line) => `> ${line}`).join("\n")}`] : []),
  ].join("\n\n");
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#ffffff">
<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#132d30;line-height:1.55;max-width:600px;margin:0 auto;padding:24px">
${content.paragraphs.map((p) => `<p style="margin:0 0 16px">${linked(lines(p))}</p>`).join("\n")}
${action ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#132d30;color:#ffffff;padding:12px 22px;border-radius:999px;text-decoration:none;display:inline-block">${escapeHtml(action.label)}</a></p><p style="margin:0 0 16px;color:#54686a;font-size:13px">Or open this address: ${escapeHtml(action.url)}</p>` : ""}
<p style="margin:28px 0 0">${lines(template.signOff)}${content.sender ? `<br><strong>${escapeHtml(content.sender)}</strong>` : ""}</p>
<div style="margin-top:16px;border-top:1px solid #d6e3e3;padding-top:16px">
<p style="margin:0;color:#54686a;font-size:13px;line-height:1.6">${lines(template.details)}</p>
${picture ? `<img src="cid:${PICTURE_ID}" alt="Notify Labs" style="display:block;margin-top:14px;border:0;height:auto;${template.picture === "own" ? "max-width:100%" : "width:180px"}">` : ""}
</div>
${quoted ? `<div style="margin-top:28px;color:#54686a;font-size:13px"><p style="margin:0 0 8px">${escapeHtml(quoted.heading)}</p><blockquote style="margin:0;border-left:3px solid #d6e3e3;padding-left:12px">${lines(quoted.text)}</blockquote></div>` : ""}
</div></body></html>`;
  return {
    text, html,
    pictures: picture ? [{ cid: PICTURE_ID, filename: `signature.${picture.type === "image/png" ? "png" : "jpg"}`, contentType: picture.type, content: picture.bytes, contentDisposition: "inline" as const }] : [],
  };
}

/** For showing on screen, where the picture has to be in the page itself. */
export function previewEmail(content: EmailContent, template: EmailTemplate) {
  const { html, pictures } = renderEmail(content, template);
  return pictures.reduce((page, picture) => page.replace(`cid:${picture.cid}`, `data:${picture.contentType};base64,${picture.content.toString("base64")}`), html);
}
