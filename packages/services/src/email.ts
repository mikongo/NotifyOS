import type { PrismaClient } from "@prisma/client";
import nodemailer, { type Transporter } from "nodemailer";
import { DEFAULT_TEMPLATE, emailTemplate, renderEmail, type EmailContent, type EmailTemplate } from "./email-template";
import { AppError, notConfigured } from "./errors";
import { configValue } from "./integration-config";

/**
 * Email over SMTP, so any provider works: Google Workspace, Zoho, Brevo, Resend, Mailgun and others.
 * Without SMTP_HOST and EMAIL_FROM nothing is sent and nothing is pretended: callers fall back to showing the link.
 */

export const emailConfigured = () => Boolean(configValue("SMTP_HOST") && configValue("EMAIL_FROM"));

let cached: { signature: string; transport: Transporter } | null = null;

function transport() {
  if (!emailConfigured()) throw notConfigured("Email is not set up. Add SMTP details in Admin → Integrations");
  const host = configValue("SMTP_HOST")!;
  const port = Number(configValue("SMTP_PORT") || 587);
  const user = configValue("SMTP_USER");
  const pass = configValue("SMTP_PASSWORD");
  // The browser tests have a stand-in without encryption. Only ever obeyed beside the disposable database.
  const standIn = process.env.NOTIFY_TEST_DB === "1" ? Number(process.env.MAIL_STAND_IN_SMTP_PORT) : 0;
  const signature = [host, port, user, pass, standIn].join("|");
  if (cached?.signature !== signature) {
    cached = {
      signature,
      // Port 465 starts encrypted; 587 and 25 upgrade with STARTTLS, which is then required.
      transport: standIn ? nodemailer.createTransport({ host: "127.0.0.1", port: standIn, ignoreTLS: true }) : nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: user ? { user, pass } : undefined, connectionTimeout: 15000 }),
    };
  }
  return cached.transport;
}

export type EmailMessage = { to: string; subject: string; paragraphs: string[]; action?: { label: string; url: string } };
/** Tests pass their own sender; the app always uses SMTP. */
export type EmailSender = (message: EmailMessage) => Promise<void>;

export async function sendEmail(message: EmailMessage, template: EmailTemplate = DEFAULT_TEMPLATE) {
  const { text, html, pictures } = renderEmail(message, template);
  await transport().sendMail({ from: configValue("EMAIL_FROM"), to: message.to, subject: message.subject, text, html, attachments: pictures });
}

export type WrittenEmail = {
  to: string[]; cc: string[]; subject: string; content: EmailContent;
  files: { filename: string; contentType: string; content: Buffer }[];
  messageId: string; inReplyTo?: string;
};

/**
 * Sends an email a person approved (email-drafts.ts decides that). Returns the message as sent, so a copy can be kept in
 * the mailbox. Built once and sent as built, so the copy is exact.
 */
export async function sendWritten(email: WrittenEmail, template: EmailTemplate) {
  const { text, html, pictures } = renderEmail(email.content, template);
  // The company's own name, not the "Notify OS" of automatic messages.
  const address = mailAddress()!;
  const built = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const raw = (await built.sendMail({
    from: { name: "Notify Labs", address }, to: email.to, cc: email.cc, subject: email.subject, messageId: email.messageId, text, html,
    ...(email.inReplyTo ? { inReplyTo: email.inReplyTo, references: [email.inReplyTo] } : {}),
    attachments: [...pictures, ...email.files],
  })).message as Buffer;
  // Signing in is tried first. Once the email itself is on its way, a lost connection can no longer be told from a
  // refusal, so everything that can fail safely has to fail here.
  await transport().verify().catch((error: { code?: string }) => {
    throw new AppError("email_failed", 502, error.code === "EAUTH" ? "The mail server refused the username or password. Nothing was sent" : "The mail server could not be reached. Nothing was sent");
  });
  const result = await transport().sendMail({ envelope: { from: address, to: [...email.to, ...email.cc] }, raw });
  return { raw, refused: (result.rejected ?? []).map(String) };
}

/** The address emails come from, without the name in front of it. */
export function mailAddress() {
  const from = configValue("EMAIL_FROM")?.trim();
  return from ? (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase() : null;
}

/**
 * Sends a sign-up or password link when email is set up. Never throws: the link is still returned to the admin,
 * so a mail problem can't block an invitation. The reason is only the error type, never the server's reply.
 */
export async function deliverLink(kind: "invitation" | "reset", to: string, link: string, expiresAt: Date, inviter?: string | null, send: EmailSender = sendEmail) {
  if (!emailConfigured()) return { emailed: false as const, reason: "Email is not set up" };
  const expires = expiresAt.toLocaleString("en-GB", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" });
  try {
    await send(kind === "invitation"
      ? {
          to, subject: "You're invited to Notify OS",
          paragraphs: [`${inviter ?? "An administrator"} has invited you to Notify OS.`, `Set your password to finish. The link works once and expires on ${expires} (Nairobi time).`],
          action: { label: "Set up my account", url: link },
        }
      : {
          to, subject: "Reset your Notify OS password",
          paragraphs: ["An administrator started a password reset for your Notify OS account.", `Choose a new password with this link. It works once and expires on ${expires} (Nairobi time). If you weren't expecting this, tell your administrator.`],
          action: { label: "Choose a new password", url: link },
        });
    return { emailed: true as const };
  } catch (error) {
    console.error(`[email] Could not send ${kind}: ${error instanceof Error ? error.name : "unknown error"}`);
    return { emailed: false as const, reason: "The email could not be sent. Check the SMTP details in Admin → Integrations" };
  }
}

/**
 * Emails notifications created in the last day to people who want them, one message per person per run.
 * Each is claimed before sending, so a crash can't send it twice; a failed send is not retried, to avoid floods.
 */
export async function sendNotificationEmails(db: PrismaClient, options: { baseUrl?: string; now?: Date; send?: EmailSender } = {}) {
  const { baseUrl = process.env.AUTH_URL ?? "", now = new Date() } = options;
  if (!emailConfigured()) return { sent: 0 };
  const template = await emailTemplate(db);
  const send = options.send ?? ((message: EmailMessage) => sendEmail(message, template));
  const since = new Date(now.getTime() - 86400000);
  const pending = await db.notification.findMany({
    where: { emailedAt: null, readAt: null, createdAt: { gte: since }, user: { status: "ACTIVE", emailNotifications: true } },
    select: { id: true, userId: true, title: true, body: true, href: true, user: { select: { email: true } } },
    orderBy: { createdAt: "asc" }, take: 200,
  });
  const byUser = new Map<string, typeof pending>();
  for (const item of pending) byUser.set(item.userId, [...(byUser.get(item.userId) ?? []), item]);
  const base = baseUrl.replace(/\/$/, "");
  let sent = 0;
  for (const items of byUser.values()) {
    const claimed = await db.notification.updateMany({ where: { id: { in: items.map((i) => i.id) }, emailedAt: null }, data: { emailedAt: now } });
    if (claimed.count === 0) continue;
    const lines = items.map((i) => [i.title, i.body].filter(Boolean).join(": ") + (i.href ? ` (${base}${i.href})` : ""));
    try {
      await send({
        to: items[0].user.email,
        subject: items.length === 1 ? items[0].title : `${items.length} new notifications in Notify OS`,
        paragraphs: [...lines, "You can turn these emails off on your Account page."],
        action: { label: "Open Notify OS", url: `${base}/` },
      });
      sent += 1;
    } catch (error) {
      console.error(`[email] Notification email failed: ${error instanceof Error ? error.name : "unknown error"}`);
    }
  }
  return { sent };
}
