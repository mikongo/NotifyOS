// A stand-in for OpenAI, Paystack, M-Pesa and Vercel, used only by the Playwright tests so they run with no key and no spending. It proves our side of the
// conversation, not OpenAI's: the real service has to be tried with a real key. The app has no knowledge of this file.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { rawEmail, startMailServer } from "../support/mail-server";

const PORT = Number(process.env.OPENAI_STUB_PORT ?? 3199);

type Item = { role?: string; content?: string; type?: string; output?: string };

function respond(body: { input: Item[]; tools: { name: string }[] }) {
  const last = body.input[body.input.length - 1];
  const usage = { input_tokens: 100, output_tokens: 20 };
  const say = (text: string) => ({ output: [{ type: "message", content: [{ type: "output_text", text }] }], usage });
  if (last.type === "function_call_output") return say(`Tool answered: ${last.output}`);

  const text = last.content ?? "";
  const call = (name: string, args: unknown) => (body.tools.some((tool) => tool.name === name)
    ? { output: [{ type: "function_call", call_id: "call-1", name, arguments: JSON.stringify(args) }], usage }
    : say(`I have no ${name} tool for you`));
  if (body.tools.some((tool) => tool.name === "sort_email")) {
    const urgent = /selected|deadline/i.test(text);
    const news = /newsletter/i.test(text);
    const lead = /your services/i.test(text);
    return call("sort_email", { priority: news ? "IGNORE" : urgent ? "URGENT" : "NEEDS_REPLY", topic: urgent ? "APPLICATION" : lead ? "LEAD" : "OTHER", summary: `The email says: ${text.split("\n\n").slice(1).join(" ").slice(0, 160)}`,
      ...(news ? {} : { reply: "Hello,\n\nThank you for your email. [CHECK: the day that suits us]" }) });
  }
  const task = text.match(/task called (.+)$/i);
  if (task) return call("create_task", { title: task[1] });
  const invoice = text.match(/invoice organisation ([0-9a-f-]{36})/i);
  if (invoice) return call("create_draft_invoice", { organisationId: invoice[1], items: [{ description: "Agent work", quantity: "1", unitPrice: "2500.00", taxCode: "VAT16" }] });
  if (/why did the build fail/i.test(text)) return call("deployment_build_log", { deploymentId: "dpl_stubfailed" });
  if (/redeploy the failed build/i.test(text)) return call("redeploy", { deploymentId: "dpl_stubfailed", reason: "The package registry timed out" });
  return say(`Stub reply to: ${text}`);
}

const deployment = { uid: "dpl_stubfailed", name: "notifyos", projectId: "prj_stub", url: "stub.vercel.app", state: "ERROR", target: "production", created: Date.now(),
  meta: { githubCommitRef: "main", githubCommitSha: "abcdef1234567", githubCommitMessage: "Stub commit" } };
const pushes: { body: string; authorization: string; urgency: string }[] = [];
let redeploys = 0;

const paystack = new Map<string, { amount: number; currency: string }>();

const mailPorts = { imap: Number(process.env.MAIL_STAND_IN_IMAP_PORT ?? 0), smtp: Number(process.env.MAIL_STAND_IN_SMTP_PORT ?? 0) };
const mail = startMailServer(mailPorts);

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const json = (value: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url === "/health") return json({ ok: true });
    const text = Buffer.concat(chunks).toString();
    // A stand-in for the phone makers' push services: it keeps what it was sent, still encrypted, for the test to open.
    if (req.url === "/push" && req.method === "POST") { pushes.push({ body: Buffer.concat(chunks).toString("base64"), authorization: String(req.headers.authorization), urgency: String(req.headers.urgency) }); res.writeHead(201); return res.end(); }
    if (req.url === "/mail/deliver") return void mail.then((server) => { server.deliver(rawEmail(JSON.parse(text))); json({ ok: true }); });
    if (req.url === "/mail/sent") return void mail.then((server) => json(server.sent));
    if (req.url === "/push/received") return json(pushes);
    if (req.url === "/paystack/transaction/initialize") {
      const body = JSON.parse(text);
      paystack.set(body.reference, { amount: Number(body.amount), currency: body.currency });
      return json({ status: true, data: { authorization_url: "https://checkout.example.test/stub", reference: body.reference } });
    }
    if (req.url?.startsWith("/paystack/transaction/verify/")) {
      const charge = paystack.get(decodeURIComponent(req.url.split("/").pop()!));
      return json({ status: true, data: { status: "success", amount: charge?.amount, currency: charge?.currency, paid_at: new Date().toISOString() } });
    }
    if (req.url?.startsWith("/mpesa/oauth/")) return json({ access_token: "stub-token" });
    if (req.url === "/mpesa/mpesa/stkpush/v1/processrequest") return json({ ResponseCode: "0", CheckoutRequestID: `ws_CO_${crypto.randomUUID()}` });
    if (req.url === "/mpesa/mpesa/stkpushquery/v1/query") return json({ ResultCode: "0", ResultDesc: "Paid" });
    if (req.url === "/vercel/redeploys") return json({ count: redeploys });
    if (req.url?.startsWith("/vercel/v13/deployments/dpl_stubfailed")) return json(deployment);
    if (req.url?.startsWith("/vercel/v3/deployments/dpl_stubfailed/events")) return json([{ type: "stderr", created: 1, payload: { text: "npm ERR! network timeout, key sk-proj-abcdefghijklmnopqrstuvwx" } }]);
    if (req.method === "POST" && req.url?.startsWith("/vercel/v13/deployments")) { redeploys += 1; return json({ ...deployment, uid: "dpl_stubnew", state: "QUEUED" }); }
    if (req.url === "/v1/responses") return json(respond(JSON.parse(Buffer.concat(chunks).toString())));
    if (req.url === "/v1/audio/transcriptions") return json({ text: "Please create a task called Voice task" });
    // Refuses unless a test's offer asks for the live voice, so the other tests cover the slower, recorded way.
    if (req.url === "/v1/realtime/calls" && text.includes("s=live-voice-test")) { res.writeHead(201, { "Content-Type": "application/sdp" }); return res.end("v=0 stub answer"); }
    res.writeHead(404);
    res.end();
  });
}).on("upgrade", (req, socket) => {
  // Reading aloud: half a second of silence, and the words it was given.
  const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const send = (event: unknown) => {
    const body = Buffer.from(JSON.stringify(event));
    const head = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
    socket.write(Buffer.concat([head, body]));
  };
  let words = "";
  let waiting = Buffer.alloc(0);
  socket.on("error", () => undefined);
  socket.on("data", (chunk) => {
    waiting = Buffer.concat([waiting, chunk]);
    for (;;) {
      if (waiting.length < 2) return;
      const long = (waiting[1] & 127) === 126;
      const start = long ? 4 : 2;
      if (waiting.length < start + 4) return;
      const length = long ? waiting.readUInt16BE(2) : waiting[1] & 127;
      if (waiting.length < start + 4 + length) return;
      const mask = waiting.subarray(start, start + 4);
      const body = Buffer.from(waiting.subarray(start + 4, start + 4 + length)).map((byte, at) => byte ^ mask[at % 4]);
      const close = (waiting[0] & 15) === 8;
      waiting = waiting.subarray(start + 4 + length);
      if (close) return void socket.end();
      const event = JSON.parse(Buffer.from(body).toString());
      if (event.type === "conversation.item.create") words = event.item.content[0].text;
      if (event.type !== "response.create") continue;
      for (let i = 0; i < 12; i++) send({ type: "response.output_audio.delta", delta: Buffer.alloc(2000).toString("base64") });
      send({ type: "response.output_audio_transcript.done", transcript: words });
      send({ type: "response.done", response: { status: "completed" } });
    }
  });
}).listen(PORT, "localhost");
