import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { CONTENT_PUBLISH, copyOf, matchesCopy, visibleAttachments } from "./content-approval";
import { confidentialIds } from "./documents";
import { AppError, badRequest, conflict, forbidden, notConfigured, notFound } from "./errors";
import { getFile } from "./file-storage";
import { configValue } from "./integration-config";
import { hasPermission, type AuthUser } from "./rbac";
import { decryptSecret, encryptSecret } from "./secrets";

/**
 * Posting to the company's own Instagram account. Only a person with marketing.approve can post, only an item whose
 * approval still describes it, only the exact versions that were approved, and only once. Agents have no tool for this.
 */

const ACCOUNT_KEY = "social.instagram";
const GRAPH = "https://graph.instagram.com";
const API = `${GRAPH}/v27.0`;
const DAY = 86_400_000;
const MAX_CAPTION = 2200;
const MEDIA_SECONDS = 15 * 60;

type Account = { token: string; userId: string; username: string; expiresAt: string; refreshedAt: string };
export type Send = typeof fetch;

const app = () => {
  const id = configValue("INSTAGRAM_APP_ID");
  const secret = configValue("INSTAGRAM_APP_SECRET");
  if (!id || !secret) throw notConfigured("Add the Instagram app ID and secret in Admin → Integrations first");
  return { id, secret };
};

const publicBase = () => {
  const base = (process.env.AUTH_URL ?? "").replace(/\/$/, "");
  if (!base) throw notConfigured("AUTH_URL is not set");
  return base;
};
export const instagramRedirect = () => `${publicBase()}/admin/integrations/instagram`;

/** Signed with a key derived from ENCRYPTION_KEY, separately for each purpose. */
function sign(purpose: string, value: string) {
  const root = process.env.ENCRYPTION_KEY;
  if (!root) throw notConfigured("ENCRYPTION_KEY is not set");
  return createHmac("sha256", createHash("sha256").update(`${purpose}:${root}`).digest()).update(value).digest("base64url");
}

function readToken(purpose: string, token: string, now = Date.now()) {
  const [value, expires, signature] = token.split(".");
  if (!value || !expires || !signature) return null;
  const expected = Buffer.from(sign(purpose, `${value}.${expires}`));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected) && Number(expires) * 1000 > now ? value : null;
}
const makeToken = (purpose: string, value: string, seconds: number, now = Date.now()) => {
  const body = `${value}.${Math.floor(now / 1000) + seconds}`;
  return `${body}.${sign(purpose, body)}`;
};

// ---- Connecting ------------------------------------------------------------------------------------------------

export function instagramConnectUrl(actor: AuthUser) {
  const query = new URLSearchParams({
    client_id: app().id, redirect_uri: instagramRedirect(), response_type: "code",
    scope: "instagram_business_basic,instagram_business_content_publish", state: makeToken("instagram-state", actor.id, 600),
  });
  return `https://www.instagram.com/oauth/authorize?${query}`;
}

/** Instagram's answers can repeat what was sent, so only its own message is passed on, never the request. */
async function call(send: Send, url: string, init?: RequestInit) {
  const response = await send(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string }; error_message?: string };
  // A server error says nothing about whether the request was carried out.
  if (response.status >= 500) throw new AppError("instagram_unknown", 502, "Instagram had a problem");
  if (!response.ok || body.error) throw new AppError("instagram_refused", 502, `Instagram refused: ${String(body.error?.message ?? body.error_message ?? response.status).slice(0, 300)}`);
  return body;
}

async function saveAccount(db: PrismaClient, account: Account) {
  const value = encryptSecret(JSON.stringify(account));
  await db.companySetting.upsert({ where: { key: ACCOUNT_KEY }, update: { value }, create: { key: ACCOUNT_KEY, value } });
}

async function savedAccount(db: PrismaClient): Promise<Account | null> {
  const row = await db.companySetting.findUnique({ where: { key: ACCOUNT_KEY } });
  if (!row) return null;
  try {
    return JSON.parse(decryptSecret(row.value)) as Account;
  } catch {
    return null;
  }
}

/** What the screen may know: the name and the expiry, never the token. */
export async function instagramStatus(db: PrismaClient) {
  const account = await savedAccount(db);
  return account ? { username: account.username, expiresAt: account.expiresAt, expired: new Date(account.expiresAt) <= new Date() } : null;
}

export async function connectInstagram(db: PrismaClient, actor: AuthUser, input: { code: string; state: string }, send: Send = fetch) {
  if (readToken("instagram-state", input.state) !== actor.id) throw badRequest("This connection link has expired. Press Connect again");
  const { id, secret } = app();
  const short = await call(send, "https://api.instagram.com/oauth/access_token", {
    method: "POST", body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: "authorization_code", redirect_uri: instagramRedirect(), code: input.code }),
  });
  const shortToken = String((short.data as { access_token: string }[] | undefined)?.[0]?.access_token ?? short.access_token ?? "");
  if (!shortToken) throw new AppError("instagram_refused", 502, "Instagram did not return a token");
  const long = await call(send, `${GRAPH}/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: secret, access_token: shortToken })}`);
  const token = String(long.access_token);
  const me = await call(send, `${API}/me?${new URLSearchParams({ fields: "user_id,username", access_token: token })}`);
  const now = Date.now();
  await saveAccount(db, { token, userId: String(me.user_id), username: String(me.username), expiresAt: new Date(now + Number(long.expires_in) * 1000).toISOString(), refreshedAt: new Date(now).toISOString() });
  await audit(db, { actorId: actor.id, action: "social.instagram_connect", entity: "CompanySetting", entityId: ACCOUNT_KEY, meta: { username: String(me.username) } });
  return { username: String(me.username) };
}

export async function disconnectInstagram(db: PrismaClient, actor: AuthUser) {
  await db.companySetting.deleteMany({ where: { key: ACCOUNT_KEY } });
  await audit(db, { actorId: actor.id, action: "social.instagram_disconnect", entity: "CompanySetting", entityId: ACCOUNT_KEY });
}

/** A token lasts about 60 days and can be renewed after a day. Renewed once it is within 30 days of ending. */
export async function refreshInstagramToken(db: PrismaClient, send: Send = fetch, now = new Date()) {
  const account = await savedAccount(db);
  if (!account) return { refreshed: false };
  const left = new Date(account.expiresAt).getTime() - now.getTime();
  if (left <= 0 || left > 30 * DAY || now.getTime() - new Date(account.refreshedAt).getTime() < DAY) return { refreshed: false };
  const next = await call(send, `${GRAPH}/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: account.token })}`);
  await saveAccount(db, { ...account, token: String(next.access_token), expiresAt: new Date(now.getTime() + Number(next.expires_in) * 1000).toISOString(), refreshedAt: now.toISOString() });
  return { refreshed: true };
}

// ---- Posting ---------------------------------------------------------------------------------------------------

/** Instagram fetches pictures from a public address, so each gets one that works for 15 minutes and for that file only. */
export const mediaToken = (versionId: string, now = Date.now()) => makeToken("public-media", versionId, MEDIA_SECONDS, now);

export async function publicMedia(db: PrismaClient, token: string) {
  const versionId = readToken("public-media", token);
  const version = versionId ? await db.documentVersion.findUnique({ where: { id: versionId }, include: { blob: true, document: { select: { isHr: true } } } }) : null;
  if (!version?.blob || version.mimeType !== "image/jpeg" || version.document.isHr || (await confidentialIds(db, [version.documentId])).size) throw notFound("That file is not available");
  const content = version.blob.storageKey ? await getFile(version.blob.storageKey) : version.blob.content;
  if (!content) throw notFound("That file is not available");
  return { content, mimeType: version.mimeType };
}

export const instagramChannel = (channel: string | null) => channel?.trim().toLowerCase() === "instagram";

export async function postToInstagram(db: PrismaClient, actor: AuthUser, contentId: string, options: { send?: Send; pause?: (ms: number) => Promise<void> } = {}) {
  const send = options.send ?? fetch;
  const pause = options.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (!hasPermission(actor, "marketing.approve")) throw forbidden("Only someone who approves marketing content can post it");
  const item = await db.contentItem.findUnique({ where: { id: contentId } });
  if (!item) throw notFound("Content not found");
  if (!instagramChannel(item.channel)) throw conflict("This item is not for Instagram");
  if (item.status !== "SCHEDULED") throw conflict("Only an approved item that has not been published can be posted");
  const approval = await db.approvalRequest.findFirst({ where: { action: CONTENT_PUBLISH, entityId: contentId, status: "APPROVED" }, orderBy: { createdAt: "desc" } });
  const copy = approval && copyOf(approval.payload);
  if (!copy || copy.voidedAt || !matchesCopy(item, copy)) throw conflict("This item changed after it was approved. Ask for approval again");
  if (copy.text.length > MAX_CAPTION) throw conflict(`Instagram captions can be at most ${MAX_CAPTION} characters`);
  if (copy.attachments.length < 1 || copy.attachments.length > 10) throw conflict("Attach 1 to 10 JPEG pictures and ask for approval again");
  if ((await visibleAttachments(db, actor, copy.attachments)).length !== copy.attachments.length) throw forbidden("You cannot open every attachment");
  const versions = await db.documentVersion.findMany({ where: { id: { in: copy.attachments.map((a) => a.versionId) } }, include: { document: { select: { isHr: true } } } });
  const confidential = await confidentialIds(db, versions.map((v) => v.documentId));
  if (versions.length !== copy.attachments.length || versions.some((v) => v.mimeType !== "image/jpeg" || v.document.isHr || confidential.has(v.documentId))) throw conflict("Every attachment must be a JPEG picture that is not HR or confidential");
  const account = await savedAccount(db);
  if (!account || new Date(account.expiresAt) <= new Date()) throw notConfigured("Connect Instagram in Admin → Integrations first");
  const base = publicBase();
  if (!base.startsWith("https://")) throw notConfigured("Instagram can only fetch pictures from a public https address, so post from the live site");

  // Claimed first: two presses, or a retry after a lost reply, must never post twice.
  const claim = `social.posted.${contentId}`;
  await db.companySetting.create({ data: { key: claim, value: new Date().toISOString() } })
    .catch(() => { throw conflict("This is already being posted, or was posted. Check Instagram"); });
  let publishing = false;
  try {
    const create = async (fields: Record<string, string>) => String((await call(send, `${API}/${account.userId}/media`, { method: "POST", body: new URLSearchParams({ ...fields, access_token: account.token }) })).id);
    const ready = async (container: string) => {
      for (let attempt = 0; attempt < 30; attempt++) {
        const status = String((await call(send, `${API}/${container}?${new URLSearchParams({ fields: "status_code", access_token: account.token })}`)).status_code);
        if (status === "FINISHED") return;
        if (status === "ERROR" || status === "EXPIRED") break;
        await pause(4000);
      }
      throw new AppError("instagram_refused", 502, "Instagram could not prepare the picture");
    };
    const urls = copy.attachments.map((a) => `${base}/api/v1/social/media/${mediaToken(a.versionId)}`);
    let container: string;
    if (urls.length === 1) container = await create({ image_url: urls[0], caption: copy.text });
    else {
      const children: string[] = [];
      for (const url of urls) {
        const child = await create({ image_url: url, is_carousel_item: "true" });
        await ready(child);
        children.push(child);
      }
      container = await create({ media_type: "CAROUSEL", children: children.join(","), caption: copy.text });
    }
    await ready(container);
    publishing = true;
    const mediaId = String((await call(send, `${API}/${account.userId}/media_publish`, { method: "POST", body: new URLSearchParams({ creation_id: container, access_token: account.token }) })).id);
    const url = await call(send, `${API}/${mediaId}?${new URLSearchParams({ fields: "permalink", access_token: account.token })}`).then((r) => String(r.permalink ?? ""), () => "");
    await db.contentItem.update({ where: { id: contentId }, data: { status: "PUBLISHED", url: url || null } });
    await audit(db, { actorId: actor.id, action: "social.instagram_post", entity: "ContentItem", entityId: contentId, meta: { approvalId: approval.id, mediaId } });
    return { url };
  } catch (error) {
    // A refusal means nothing went out. Silence after asking to publish might mean it did, so the claim stays.
    const refused = error instanceof AppError && error.code !== "instagram_unknown";
    if (!publishing || refused) await db.companySetting.deleteMany({ where: { key: claim } });
    if (publishing && !refused) throw conflict("Instagram did not answer. Check the account before trying anything else");
    throw error;
  }
}
