import { ImapFlow } from "imapflow";
import { AppError, notConfigured } from "./errors";
import { configValue } from "./integration-config";

/**
 * The only module that opens the company mailbox (IMAP). It opens the inbox read-only, so nothing there is moved,
 * deleted or even marked as read. The one thing it adds is a copy of what was sent from here, in the Sent folder.
 * It signs in with the same username and password as sending.
 */
const MAX_BYTES = 1_000_000;

export type RawEmail = { uid: number; source: Buffer; receivedAt: Date };
export type Place = { uidValidity: string; lastUid: number } | null;
/** Everything after `place`, oldest first and at most `limit`. With no place, or a rebuilt mailbox, from `since`. */
export type Mailbox = (place: Place, since: Date, limit: number) => Promise<{ uidValidity: string; emails: RawEmail[] }>;

const host = () => configValue("IMAP_HOST") || configValue("SMTP_HOST");
export const mailboxConfigured = () => Boolean(host() && configValue("SMTP_USER") && configValue("SMTP_PASSWORD"));

function connection() {
  if (!mailboxConfigured()) throw notConfigured("Add the email server, username and password in Admin → Integrations first");
  const auth = { user: configValue("SMTP_USER")!, pass: configValue("SMTP_PASSWORD")! };
  // A stand-in without encryption for the tests, only ever obeyed beside the disposable database.
  const standIn = process.env.NOTIFY_TEST_DB === "1" ? Number(process.env.MAIL_STAND_IN_IMAP_PORT) : 0;
  return new ImapFlow({
    ...(standIn ? { host: "127.0.0.1", port: standIn, secure: false, doSTARTTLS: false } : { host: host()!, port: 993, secure: true }),
    auth, logger: false, disableAutoIdle: true, connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 25_000,
  });
}

/** The server's own words can repeat what was sent, so only the kind of failure is passed on. */
function mailboxError(error: unknown) {
  if (error instanceof AppError) return error;
  return (error as { authenticationFailed?: boolean }).authenticationFailed
    ? new AppError("mailbox_refused", 502, "The mail server refused the username or password")
    : new AppError("mailbox_unreachable", 502, "The mailbox could not be opened. Check the incoming server in Admin → Integrations");
}

async function using<T>(work: (client: ImapFlow) => Promise<T>) {
  const client = connection();
  // Without a listener, a connection that drops later would stop the whole app.
  client.on("error", () => undefined);
  try {
    await client.connect();
    return await work(client);
  } catch (error) {
    throw mailboxError(error);
  } finally {
    client.close();
  }
}

export const readMailbox: Mailbox = (place, since, limit) => using(async (client) => {
  const box = await client.mailboxOpen("INBOX", { readOnly: true });
  const uidValidity = String(box.uidValidity);
  const after = place?.uidValidity === uidValidity ? place.lastUid : 0;
  if (!box.exists) return { uidValidity, emails: [] };
  const found = await client.search(after ? { uid: `${after + 1}:*` } : { since }, { uid: true });
  // "5:*" always answers with the last message, even when it is older than 5.
  const uids = (found || []).filter((uid) => uid > after).sort((a, b) => a - b).slice(0, limit);
  const emails: RawEmail[] = [];
  if (uids.length) {
    for await (const item of client.fetch(uids, { uid: true, internalDate: true, source: { maxLength: MAX_BYTES } }, { uid: true })) {
      if (item.source) emails.push({ uid: item.uid, source: item.source, receivedAt: item.internalDate ? new Date(item.internalDate) : new Date() });
    }
  }
  return { uidValidity, emails: emails.sort((a, b) => a.uid - b.uid) };
});

export type KeepCopy = (raw: Buffer) => Promise<void>;
export const keepSentCopy: KeepCopy = (raw) => using(async (client) => {
  const folders = await client.list();
  const sent = folders.find((folder) => folder.specialUse === "\\Sent") ?? folders.find((folder) => /(^|[./])Sent( Items| Messages)?$/i.test(folder.path));
  if (sent) await client.append(sent.path, raw, ["\\Seen"]);
});
