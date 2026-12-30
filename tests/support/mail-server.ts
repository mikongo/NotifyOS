// A tiny mail server for the tests: just enough IMAP and SMTP for one mailbox, without encryption. It records every
// command, so a test can prove the inbox was only ever read. The real server has to be tried with the real mailbox.
import { createServer, type AddressInfo, type Server } from "node:net";

export type Delivered = { from: string; to: string[]; raw: string };
export const PASSWORD = "stand-in-mail-password";

export function rawEmail(input: { from: string; subject: string; text?: string; html?: string; id?: string; replyTo?: string; file?: string }) {
  const { from, subject, text, html, id = `${Math.random().toString(36).slice(2)}@sender.test`, replyTo, file } = input;
  const head = [`From: ${from}`, "To: info@notify.test", `Subject: ${subject}`, `Message-ID: <${id}>`, `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0", ...(replyTo ? [`Reply-To: ${replyTo}`] : [])];
  const body = [`Content-Type: text/${html ? "html" : "plain"}; charset=utf-8`, "", html ?? text ?? ""];
  if (!file) return [...head, ...body].join("\r\n");
  return [...head, 'Content-Type: multipart/mixed; boundary="b1"', "", "--b1", ...body, "--b1", `Content-Type: application/pdf; name="${file}"`, `Content-Disposition: attachment; filename="${file}"`, "Content-Transfer-Encoding: base64", "", "JVBERi0xLjQ=", "--b1--", ""].join("\r\n");
}

export async function startMailServer(ports: { imap?: number; smtp?: number } = {}) {
  const inbox: { uid: number; raw: string; date: Date }[] = [];
  const sent: Delivered[] = [];
  const copies: string[] = [];
  const commands: string[] = [];
  const state = { uidValidity: 1, refuse: "" as "" | "recipient" | "silent" };
  let nextUid = 1;

  const imap = createServer((socket) => {
    let buffer = "";
    let literal: { tag: string; size: number } | null = null;
    socket.on("error", () => undefined);
    const say = (line: string) => socket.write(`${line}\r\n`, "latin1");
    say("* OK [CAPABILITY IMAP4rev1 SPECIAL-USE] ready");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      for (;;) {
        if (literal) {
          if (buffer.length < literal.size + 2) return;
          copies.push(Buffer.from(buffer.slice(0, literal.size), "latin1").toString("utf8"));
          buffer = buffer.slice(literal.size + 2);
          say(`${literal.tag} OK APPEND done`);
          literal = null;
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const [, tag, rest] = /^(\S+) (.*)$/.exec(line) ?? [];
        if (!tag) continue;
        const command = rest.toUpperCase();
        commands.push(command.startsWith("LOGIN") ? "LOGIN" : rest);
        if (command.startsWith("LOGIN")) say(rest.includes(PASSWORD) ? `${tag} OK signed in` : `${tag} NO [AUTHENTICATIONFAILED] wrong`);
        else if (command.startsWith("CAPABILITY")) { say("* CAPABILITY IMAP4rev1 SPECIAL-USE"); say(`${tag} OK done`); }
        else if (command.startsWith("LIST")) { say('* LIST (\\HasNoChildren) "." INBOX'); say('* LIST (\\HasNoChildren \\Sent) "." INBOX.Sent'); say(`${tag} OK done`); }
        else if (command.startsWith("EXAMINE") || command.startsWith("SELECT")) {
          say(`* ${inbox.length} EXISTS`); say("* 0 RECENT"); say("* FLAGS (\\Seen)"); say(`* OK [UIDVALIDITY ${state.uidValidity}] ok`); say(`* OK [UIDNEXT ${nextUid}] ok`);
          say(`${tag} OK [${command.startsWith("EXAMINE") ? "READ-ONLY" : "READ-WRITE"}] done`);
        } else if (command.startsWith("UID SEARCH")) {
          const from = Number(/UID (\d+):\*/.exec(command.slice(10))?.[1] ?? 0);
          const uids = inbox.filter((mail) => mail.uid >= from).map((mail) => mail.uid);
          // Real servers answer "9:*" with the last message even when it is older.
          if (!uids.length && inbox.length) uids.push(inbox[inbox.length - 1].uid);
          say(`* SEARCH ${uids.join(" ")}`); say(`${tag} OK done`);
        } else if (command.startsWith("UID FETCH")) {
          const wanted = command.split(" ")[2].split(",").flatMap((part) => { const [a, b = a] = part.split(":").map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
          inbox.forEach((mail, index) => {
            if (!wanted.includes(mail.uid)) return;
            const raw = Buffer.from(mail.raw, "utf8");
            const [day, , month, year, time] = [String(mail.date.getUTCDate()).padStart(2, " "), "", mail.date.toUTCString().slice(8, 11), mail.date.getUTCFullYear(), mail.date.toISOString().slice(11, 19)];
            say(`* ${index + 1} FETCH (UID ${mail.uid} INTERNALDATE "${day}-${month}-${year} ${time} +0000" BODY[]<0> {${raw.length}}`);
            socket.write(raw);
            say(")");
          });
          say(`${tag} OK done`);
        } else if (command.startsWith("APPEND")) { literal = { tag, size: Number(/\{(\d+)\+?\}$/.exec(rest)?.[1]) }; say("+ go on"); }
        else if (command.startsWith("LOGOUT")) { say("* BYE"); say(`${tag} OK done`); socket.end(); }
        else say(`${tag} OK done`);
      }
    });
  });

  const smtp = createServer((socket) => {
    let buffer = "";
    let data = false;
    let mail: Delivered = { from: "", to: [], raw: "" };
    socket.on("error", () => undefined);
    const say = (line: string) => socket.write(`${line}\r\n`);
    say("220 stand-in");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (data) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          mail.raw = buffer.slice(0, end).replace(/\r\n\.\./g, "\r\n.");
          buffer = buffer.slice(end + 5);
          data = false;
          sent.push(mail);
          mail = { from: "", to: [], raw: "" };
          // Taken, but the answer never arrives.
          if (state.refuse === "silent") { socket.destroy(); return; }
          say("250 taken");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (/^EHLO/i.test(line)) say("250 stand-in");
        else if (/^MAIL FROM/i.test(line)) { mail.from = /<(.*?)>/.exec(line)![1]; say("250 ok"); }
        else if (/^RCPT TO/i.test(line)) { if (state.refuse === "recipient") say("550 no such person"); else { mail.to.push(/<(.*?)>/.exec(line)![1]); say("250 ok"); } }
        else if (/^DATA/i.test(line)) { data = true; say("354 go on"); }
        else if (/^QUIT/i.test(line)) { say("221 bye"); socket.end(); }
        else say("250 ok");
      }
    });
  });

  const listen = (server: Server, port = 0) => new Promise<number>((resolve) => server.listen(port, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  const [imapPort, smtpPort] = [await listen(imap, ports.imap), await listen(smtp, ports.smtp)];
  return {
    imapPort, smtpPort, sent, copies, commands, state,
    deliver: (raw: string, date = new Date()) => { inbox.push({ uid: nextUid++, raw, date }); },
    stop: () => { imap.close(); smtp.close(); },
  };
}
