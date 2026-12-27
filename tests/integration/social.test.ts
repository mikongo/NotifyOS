import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uploadDocument } from "../../packages/services/src/documents";
import { connectInstagram, instagramConnectUrl, instagramStatus, mediaToken, postToInstagram, publicMedia } from "../../packages/services/src/social";

const prisma = new PrismaClient();
const actor = { id: crypto.randomUUID(), roles: [{ name: "SUPER_ADMIN", permissions: ["*"] }] };
const writer = { id: crypto.randomUUID(), roles: [{ name: "MARKETING", permissions: ["marketing.write"] }] };
const calls: string[] = [];
const instagram = (async (url: string, init?: RequestInit) => {
  calls.push(`${init?.method ?? "GET"} ${url.split("?")[0]}`);
  const body = url.includes("oauth/access_token") ? { data: [{ access_token: "short" }] } : url.includes("/access_token") ? { access_token: "long-secret", expires_in: 5_000_000 }
    : url.includes("/me?") ? { user_id: "77", username: "notify" } : url.includes("status_code") ? { status_code: "FINISHED" } : url.includes("permalink") ? { permalink: "https://instagram.com/p/x" } : { id: "99" };
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch;

describe("instagram", () => {
  beforeAll(async () => { await prisma.user.create({ data: { id: actor.id, email: `social-${actor.id}@notify.test` } }); process.env.INSTAGRAM_APP_ID = "app"; process.env.INSTAGRAM_APP_SECRET = "secret"; process.env.AUTH_URL = "https://bos.example.test"; process.env.ENCRYPTION_KEY ||= Buffer.alloc(32, 1).toString("base64"); });
  afterAll(async () => { await prisma.companySetting.deleteMany({ where: { key: { startsWith: "social." } } }); await prisma.$disconnect(); });

  it("connects only the person who started, and never stores the token in the clear", async () => {
    const state = new URL(instagramConnectUrl(actor)).searchParams.get("state")!;
    await expect(connectInstagram(prisma, writer, { code: "c", state }, instagram)).rejects.toThrow(/expired/);
    await connectInstagram(prisma, actor, { code: "c", state }, instagram);
    expect((await instagramStatus(prisma))?.username).toBe("notify");
    const row = await prisma.companySetting.findUniqueOrThrow({ where: { key: "social.instagram" } });
    expect(row.value).not.toContain("long-secret");
  });

  it("serves a picture only to a signed, unexpired token", async () => {
    await expect(publicMedia(prisma, "a.b.c")).rejects.toThrow(/not available/);
    await expect(publicMedia(prisma, mediaToken(crypto.randomUUID(), Date.now() - 3_600_000))).rejects.toThrow(/not available/);
  });

  it("posts the approved picture once, and will not try again after an unclear answer", async () => {
    const picture = await uploadDocument(prisma, actor, { filename: "post.jpg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) });
    const approved = async () => {
      const publishDate = new Date();
      const item = await prisma.contentItem.create({ data: { title: "Ready", channel: "Instagram", status: "SCHEDULED", publishDate } });
      const attachments = [{ documentId: picture.id, versionId: (await prisma.document.findUniqueOrThrow({ where: { id: picture.id } })).currentVersionId! }];
      await prisma.approvalRequest.create({ data: { action: "content.publish", entityType: "ContentItem", entityId: item.id, summary: "s", status: "APPROVED", requestedBy: actor.id,
        payload: { title: "Ready", text: "Caption", channel: "Instagram", publishDate: publishDate.toISOString(), campaignId: null, campaignName: null, attachments, files: [] } } });
      return item;
    };
    const item = await approved();
    await expect(postToInstagram(prisma, actor, item.id, { send: instagram })).resolves.toEqual({ url: "https://instagram.com/p/x" });
    expect((await prisma.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("PUBLISHED");
    await expect(postToInstagram(prisma, actor, item.id, { send: instagram })).rejects.toThrow(/not been published/);

    const unclear = await approved();
    const broken = (async (url: string, init?: RequestInit) => (url.endsWith("/media_publish") ? new Response("{}", { status: 500 }) : instagram(url, init))) as typeof fetch;
    await expect(postToInstagram(prisma, actor, unclear.id, { send: broken })).rejects.toThrow(/Check the account/);
    await expect(postToInstagram(prisma, actor, unclear.id, { send: instagram })).rejects.toThrow(/already being posted/);
  });

  it("refuses to post without the permission, an approval or pictures", async () => {
    const item = await prisma.contentItem.create({ data: { title: "Post", channel: "Instagram", status: "SCHEDULED", publishDate: new Date() } });
    await expect(postToInstagram(prisma, writer, item.id, { send: instagram })).rejects.toThrow(/approves marketing/);
    calls.length = 0;
    await expect(postToInstagram(prisma, actor, item.id, { send: instagram })).rejects.toThrow(/approval again/);
    expect(calls).toEqual([]);
    await prisma.contentItem.delete({ where: { id: item.id } });
  });
});
