import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { executeRun } from "../../packages/services/src/workflows";
import { E2E_PASSWORD } from "./global-setup";

// OpenAI is replaced by tests/e2e/openai-stub.ts here. Everything on our side is real: routes, permissions, database, approvals.
const FINANCE = "shell-finance@notify.test";
const ADMIN = "shell-admin@notify.test";
const SALES = "shell-sales@notify.test";
const MEMBER = "shell-member@notify.test";
const ORIGIN = { Origin: "http://localhost:3101" };
const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "User menu" })).toBeVisible();
}

async function asUser(browser: Browser, email: string) {
  const context = await browser.newContext({ baseURL: "http://localhost:3101" });
  const page = await context.newPage();
  await login(page, email);
  return { page, close: () => context.close() };
}

/** The agents are in the panel at the side of each page. The Sekani page is the command centre. */
async function openAgents(page: Page) {
  await page.goto("/tasks");
  await expect(async () => {
    await page.getByRole("button", { name: "Open Sekani" }).click({ timeout: 3000 });
    await expect(page.getByTestId("agent-chat")).toBeVisible({ timeout: 3000 });
  }).toPass();
}

async function ask(page: Page, agent: string, message: string) {
  const chat = page.getByTestId("agent-chat");
  await chat.getByLabel("Agent", { exact: true }).selectOption(agent);
  await chat.getByLabel("Message to Sekani").fill(message);
  await chat.getByRole("button", { name: "Send" }).click();
  return chat;
}

test("a person chats with an agent, and the reply comes from the model", async ({ page }) => {
  await login(page, SALES);
  await openAgents(page);
  const chat = await ask(page, "crm", "What is new today?");
  await expect(chat.getByTestId("turn-agent")).toContainText("Stub reply to: What is new today?");
  await page.goto("/ai/runs");
  const run = page.getByTestId("agent-run").filter({ hasText: "What is new today?" });
  await expect(run).toContainText("CRM agent");
  await expect(run).toContainText("USD 0.000165");
});

test("a level 2 action runs for the person, and shows what happened", async ({ page }) => {
  await login(page, SALES);
  await openAgents(page);
  const title = `Agent task ${Date.now()}`;
  const chat = await ask(page, "crm", `Please make a task called ${title}`);
  await expect(chat.getByTestId("tool-call").filter({ hasText: "create task" })).toHaveAttribute("data-status", "EXECUTED");
  await page.goto("/tasks/my");
  await expect(page.getByText(title).first()).toBeVisible();
});

test("a role without the tool is refused, whatever the agent is asked", async ({ page }) => {
  await login(page, SALES);
  const organisations = await (await page.request.get("/api/v1/organisations")).json();
  const organisation = organisations.data.items?.[0]?.id ?? "7f0c7a1e-1111-4111-8111-111111111111";
  await openAgents(page);
  // Another department's agent is neither offered nor reachable.
  await expect(page.getByTestId("agent-chat").getByLabel("Agent", { exact: true }).locator('option[value="finance"]')).toHaveCount(0);
  expect((await page.request.post("/api/v1/agents/finance/runs", { headers: ORIGIN, data: { message: "Hi" } })).status()).toBe(403);
  const chat = await ask(page, "sales", `Create an invoice organisation ${organisation}`);
  await expect(chat.getByTestId("turn-agent")).toContainText("no create_draft_invoice tool");
  expect(await prisma.approvalRequest.count({ where: { action: "agent.action", summary: { contains: "Agent work" }, requester: { email: SALES } } })).toBe(0);
});

test("a financial action waits for someone else, and the requester cannot approve it", async ({ page, browser }) => {
  await login(page, FINANCE);
  const setup = await asUser(browser, ADMIN);
  const created = await setup.page.request.post("/api/v1/organisations", { headers: ORIGIN, data: { name: `Agent Client ${Date.now()}` } });
  const organisation = (await created.json()).data;
  await setup.close();
  const invoicesFor = () => prisma.invoice.count({ where: { organisationId: organisation.id } });

  await openAgents(page);
  const chat = await ask(page, "finance", `Create an invoice organisation ${organisation.id}`);
  const pending = chat.getByTestId("tool-call").filter({ hasText: "create draft invoice" });
  await expect(pending).toHaveAttribute("data-status", "AWAITING_APPROVAL");
  await expect(chat.getByTestId("turn-agent")).toContainText("Not done yet");
  expect(await invoicesFor()).toBe(0);

  // The requester sees it, cannot decide it, and the API refuses too.
  await page.goto("/approvals");
  const own = page.getByTestId("approval-pending").filter({ hasText: organisation.name });
  await expect(own).toContainText("Your request: someone else must decide");
  const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { action: "agent.action", summary: { contains: organisation.name } } });
  expect((await page.request.post(`/api/v1/approvals/${approval.id}/decide`, { headers: ORIGIN, data: { approved: true } })).status()).toBe(403);
  expect(await invoicesFor()).toBe(0);

  const admin = await asUser(browser, ADMIN);
  await admin.page.goto("/approvals");
  const row = admin.page.getByTestId("approval-pending").filter({ hasText: organisation.name });
  await expect(row).toContainText("Finance agent");
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(row).toHaveCount(0);
  await admin.close();

  await expect.poll(invoicesFor).toBe(1);
  const invoice = await prisma.invoice.findFirstOrThrow({ where: { organisationId: organisation.id }, include: { createdBy: true } });
  expect(invoice.status).toBe("DRAFT");
  expect(invoice.createdBy?.email).toBe(FINANCE);
  await page.goto("/ai/runs");
  await expect(page.getByTestId("agent-run").filter({ hasText: organisation.id }).locator('[data-status="EXECUTED"]')).toBeVisible();
});

test("managers can change an agent and see usage, others cannot", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/ai/agents");
  const card = page.getByTestId("agent-marketing");
  await expect(card).toContainText("Level 2");
  await card.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Highest autonomy level").selectOption("1");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Level 1");
  expect(await prisma.auditLog.count({ where: { action: "agent.update" } })).toBeGreaterThan(0);
  const restore = await page.request.patch("/api/v1/agents/marketing", { headers: ORIGIN, data: { maxLevel: 2 } });
  expect(restore.status()).toBe(200);
});

test("roles without agents get only their messages, and the API refuses the rest", async ({ page }) => {
  await login(page, MEMBER);
  // The page opens, because Sekani can have a message for anyone, but there is nothing to talk to and no figures.
  await page.goto("/ai");
  await expect(page.getByTestId("sekani-console")).toContainText("Nothing new");
  await expect(page.getByRole("button", { name: "Talk", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("sekani-radar")).toHaveCount(0);
  expect((await page.request.get("/api/v1/sekani/pulse")).status()).toBe(403);
  expect((await page.request.post("/api/v1/sekani/nudges", { headers: ORIGIN, data: { userId: crypto.randomUUID() } })).status()).toBe(403);
  expect((await page.request.post("/api/v1/agents/crm/runs", { headers: ORIGIN, data: { message: "Hi" } })).status()).toBe(403);
  expect((await page.request.get("/api/v1/agents")).status()).toBe(403);
  const speak = await page.request.post("/api/v1/voice/speak", { headers: ORIGIN, data: { text: "Hi" } });
  expect(speak.status()).toBe(403);
});

test("someone with agents but not management cannot edit agents or see everyone's runs", async ({ page }) => {
  await login(page, SALES);
  await page.goto("/ai/agents");
  await expect(page).toHaveURL(/\/forbidden/);
  expect((await page.request.patch("/api/v1/agents/crm", { headers: ORIGIN, data: { maxLevel: 3 } })).status()).toBe(403);
  expect((await page.request.get("/api/v1/agents/runs?all=true")).status()).toBe(403);
});

test.describe("voice, with a fake microphone", () => {
  test("a spoken change waits for a press, and only the Sekani page has the microphone", async ({ page }) => {
    await login(page, SALES);
    await page.goto("/crm/organisations");
    await expect(page.getByRole("navigation", { name: "CRM sections" })).toBeVisible();
    await expect(page.getByRole("button", { name: /talk/i })).toHaveCount(0);

    await page.goto("/ai");
    const status = page.getByTestId("sekani-status");
    const transcript = page.getByTestId("sekani-transcript");
    await page.getByRole("button", { name: "Talk", exact: true }).click();
    await expect(status).toContainText("I'm listening");
    await page.getByRole("button", { name: "Send now" }).click();
    await expect(transcript).toContainText("Please create a task called Voice task");
    // Talk would stay on and the test microphone would ask again. What was asked is still answered.
    await page.getByRole("button", { name: "Turn off" }).click();
    const call = transcript.getByTestId("tool-call").first();
    await expect(call).toHaveAttribute("data-status", "AWAITING_CONFIRMATION");
    await expect(call).toContainText("Voice task");
    // Unconfirmed, so nothing has been created.
    expect(await prisma.task.count({ where: { title: "Voice task" } })).toBe(0);
    await call.getByRole("button", { name: "Confirm" }).click();
    await expect(call).toHaveAttribute("data-status", "EXECUTED");
    expect(await prisma.task.count({ where: { title: "Voice task" } })).toBe(1);
  });

  test("talk stays on between replies, and turning it off releases the microphone", async ({ page }) => {
    await login(page, SALES);
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await original(constraints);
        (window as unknown as { recordedStream: MediaStream }).recordedStream = stream;
        return stream;
      };
    });
    const every = (state: string) => page.evaluate((wanted) => (window as unknown as { recordedStream: MediaStream }).recordedStream.getTracks().every((track) => track.readyState === wanted), state);
    await page.goto("/ai");
    const status = page.getByTestId("sekani-status");
    await page.getByRole("button", { name: "Talk", exact: true }).click();
    await expect(status).toContainText("I'm listening");
    expect(await every("live")).toBe(true);
    await page.getByRole("button", { name: "Send now" }).click();
    await expect(page.getByTestId("sekani-transcript")).toContainText("Voice task");
    // Talk stays on: once the reply is over it listens again, until it is turned off.
    await expect(status).toContainText("I'm listening");
    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByRole("button", { name: "Talk", exact: true })).toBeVisible();
    expect(await every("ended")).toBe(true);
  });
});

test("a blocked microphone explains itself, and typing still works", async ({ page }) => {
  await login(page, SALES);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  });
  await page.goto("/ai");
  await page.getByRole("button", { name: "Talk", exact: true }).click();
  await expect(page.getByText("Microphone access is blocked")).toBeVisible();
  await page.getByRole("textbox", { name: "Ask Sekani" }).fill("Hello by typing");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("sekani-transcript")).toContainText("Stub reply to: Hello by typing");
});

test("the API refuses an unsupported audio type", async ({ page }) => {
  await login(page, SALES);
  const response = await page.request.post("/api/v1/voice/transcribe", { headers: ORIGIN, multipart: { file: { name: "x.html", mimeType: "text/html", buffer: Buffer.from("<script>") } } });
  expect(response.status()).toBe(415);
});

test.describe("workflows screen", () => {
  test("says the worker is off, shows queued work, and retries a failed run", async ({ page }) => {
    await login(page, ADMIN);
    const name = `Workflow Lead ${Date.now()}`;
    const created = await page.request.post("/api/v1/leads", { headers: ORIGIN, data: { name } });
    expect(created.status()).toBe(201);
    const lead = (await created.json()).data;
    const dedupeKey = `new_lead:${lead.id}`;

    await page.goto("/admin/workflows");
    await expect(page.getByTestId("worker-stopped")).toContainText("REDIS_URL is not set");
    await expect(page.getByTestId("workflow-run").first()).toBeVisible();
    const run = await prisma.workflowRun.findUniqueOrThrow({ where: { dedupeKey } });
    expect(run.status).toBe("QUEUED");

    // What the worker does for each job, with the queue itself left out because this machine has no Redis.
    await executeRun(prisma, run.id);
    await page.goto(`/admin/workflows?status=SUCCEEDED`);
    await expect(page.getByTestId("workflow-run").first()).toHaveAttribute("data-status", "SUCCEEDED");
    expect(await prisma.activity.count({ where: { leadId: lead.id } })).toBe(1);

    await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "DEAD", attempts: 5, lastError: "Example failure" } });
    await page.goto("/admin/workflows?status=DEAD");
    const dead = page.getByTestId("workflow-run").filter({ hasText: "Example failure" });
    await dead.getByRole("button", { name: "Retry" }).click();
    await expect(dead).toHaveCount(0);
    expect((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("QUEUED");
  });

  test("is closed to everyone without workflows.manage", async ({ page }) => {
    await login(page, FINANCE);
    await page.goto("/admin/workflows");
    await expect(page).toHaveURL(/\/forbidden/);
    expect((await page.request.get("/api/v1/workflows/runs")).status()).toBe(403);
    expect((await page.request.post(`/api/v1/workflows/runs/${crypto.randomUUID()}/retry`, { headers: ORIGIN })).status()).toBe(403);
  });
});

test("the Deployments agent reads a failed build, and a redeploy waits for someone else", async ({ page, browser }) => {
  const redeploys = async () => (await (await fetch("http://localhost:3199/vercel/redeploys")).json()).count as number;
  const before = await redeploys();
  await login(page, ADMIN);
  await openAgents(page);
  const chat = await ask(page, "deployments", "Why did the build fail?");
  await expect(chat.getByTestId("turn-agent")).toContainText("network timeout");
  await expect(chat.getByTestId("turn-agent")).not.toContainText("sk-proj-");

  await ask(page, "deployments", "Redeploy the failed build");
  const call = chat.getByTestId("tool-call").filter({ hasText: "redeploy" });
  const asked = { action: "agent.action", summary: { contains: "Redeploy production from main@abcdef1" } };
  // It has read a build log, which is outside text, so the person asking confirms before anyone is asked to approve.
  await expect(call).toHaveAttribute("data-status", "AWAITING_CONFIRMATION");
  expect(await prisma.approvalRequest.count({ where: asked })).toBe(0);
  await call.getByRole("button", { name: "Confirm" }).click();
  await expect(call).toHaveAttribute("data-status", "AWAITING_APPROVAL");
  expect(await redeploys()).toBe(before);
  const approval = await prisma.approvalRequest.findFirstOrThrow({ where: asked });
  expect((await page.request.post(`/api/v1/approvals/${approval.id}/decide`, { headers: ORIGIN, data: { approved: true } })).status()).toBe(403);

  const member = await asUser(browser, SALES);
  expect((await member.page.request.post("/api/v1/agents/deployments/runs", { headers: ORIGIN, data: { message: "Why did the build fail?" } })).status()).toBe(403);
  await member.close();
  expect(await redeploys()).toBe(before);

  const founder = await asUser(browser, "shell-founder@notify.test");
  await founder.page.goto("/approvals");
  const row = founder.page.getByTestId("approval-pending").filter({ hasText: "Redeploy production" });
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(row).toHaveCount(0);
  await founder.close();
  await expect.poll(redeploys).toBe(before + 1);
});

test.describe("the Sekani command centre", () => {
  test("a director sees who is behind, calls them out, and that person hears it on their page", async ({ page, browser }) => {
    const member = await prisma.user.findUniqueOrThrow({ where: { email: MEMBER } });
    await prisma.sekaniMessage.deleteMany({ where: { userId: member.id } });
    const title = `Late work ${Date.now()}`;
    const task = await prisma.task.create({ data: { title, assigneeId: member.id, dueDate: new Date(Date.now() - 5 * 86_400_000) } });
    await login(page, "shell-founder@notify.test");
    await page.goto("/ai");
    await expect(page.getByTestId("sekani-area-team")).toBeVisible();
    await page.getByTestId("sekani-address").getByRole("button", { name: "Miss", exact: true }).click();
    await expect(page.getByTestId("sekani-address")).toHaveCount(0);
    const row = page.getByTestId("sekani-person").filter({ hasText: MEMBER });
    await row.getByRole("button", { name: `Call out ${MEMBER}` }).click();
    expect(await prisma.sekaniMessage.count({ where: { userId: member.id, kind: "NUDGE" } })).toBe(0);
    await row.getByRole("button", { name: `Send ${MEMBER} the message` }).click();
    await expect(row).toContainText("Messaged today");
    await page.getByRole("button", { name: "Brief me" }).click();
    await expect(page.getByTestId("sekani-transcript")).toContainText(/Good (morning|afternoon|evening), miss\./);

    const other = await asUser(browser, MEMBER);
    await other.page.getByRole("button", { name: /Notifications, \d+ unread/ }).click();
    await other.page.getByRole("link", { name: /Sekani has a message for you/ }).first().click();
    const message = other.page.getByTestId("sekani-message").filter({ hasText: "Your tasks need attention" });
    await message.getByRole("button", { name: "Read it" }).click();
    await expect(other.page.getByTestId("sekani-transcript")).toContainText(title);
    await expect(message).toHaveCount(0);
    await other.close();
    await prisma.task.delete({ where: { id: task.id } });
  });

  test("talking shows each state, and pausing stops it and is remembered", async ({ page }) => {
    await login(page, SALES);
    await page.goto("/ai");
    const status = page.getByTestId("sekani-status");
    await page.getByRole("button", { name: "Talk", exact: true }).click();
    await expect(status).toContainText("I'm listening");
    await expect(page.getByTestId("sekani-globe")).toHaveAttribute("data-phase", "listening");
    await page.getByRole("button", { name: "Send now" }).click();
    const transcript = page.getByTestId("sekani-transcript");
    await expect(transcript).toContainText("Please create a task called Voice task");
    await expect(transcript.getByTestId("tool-call").first()).toHaveAttribute("data-status", "AWAITING_CONFIRMATION");
    // The stub's reply holds a long unbroken id. The panel hides what spills out, so its own width is what counts.
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.getByTestId("sekani-console").evaluate((panel) => panel.scrollWidth - panel.clientWidth)).toBe(0);
    await page.setViewportSize(viewport);
    await expect(status).toContainText("I'm listening");
    await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(status).toHaveText("Paused");
    await expect(page.getByRole("button", { name: "Talk", exact: true })).toBeDisabled();
    await page.reload();
    await expect(status).toHaveText("Paused");
    await page.getByRole("button", { name: "Resume" }).click();
    await page.getByLabel("Ask Sekani").fill("How are we doing?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(transcript).toContainText("Stub reply to: How are we doing?");
  });

  test("Hi Sekani works from another page once switched on", async ({ page }) => {
    await page.addInitScript(() => {
      // Chromium in tests has no speech service, so this stands in for it.
      class Fake { onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; start() { (window as unknown as { heard: Fake }).heard = this; } abort() { this.onend?.(); } }
      Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake });
    });
    await login(page, SALES);
    await page.goto("/ai");
    await page.getByLabel(/Answer to/).check();
    await page.goto("/crm/organisations");
    await page.waitForFunction(() => "heard" in window);
    await page.evaluate(() => (window as unknown as { heard: { onresult: (e: unknown) => void } }).heard.onresult({ resultIndex: 0, results: [[{ transcript: "hi Sekani" }]] }));
    await expect(page).toHaveURL(/\/ai$/);
    await expect(page.getByTestId("sekani-status")).toContainText("I'm listening");
  });

  test("a live conversation keeps going, can be interrupted, and asks before it changes anything", async ({ page }) => {
    await login(page, SALES);
    // The other end of a real WebRTC call, standing in for OpenAI inside the same browser.
    await page.addInitScript(() => {
      const w = window as unknown as { far: { channel?: RTCDataChannel; sent: { type: string }[]; peer?: RTCPeerConnection; tone?: GainNode; answer: (sdp: string) => Promise<string>; say: (event: unknown) => void } };
      w.far = {
        sent: [],
        say: (event) => w.far.channel!.send(JSON.stringify(event)),
        async answer(sdp) {
          const peer = new RTCPeerConnection();
          w.far.peer = peer;
          const context = new AudioContext();
          const tone = context.createOscillator();
          const loud = context.createGain();
          loud.gain.value = 0;
          const out = context.createMediaStreamDestination();
          tone.connect(loud).connect(out);
          tone.start();
          w.far.tone = loud;
          peer.addTrack(out.stream.getAudioTracks()[0], out.stream);
          peer.ondatachannel = ({ channel }) => { w.far.channel = channel; channel.onmessage = ({ data }) => w.far.sent.push(JSON.parse(data)); };
          await peer.setRemoteDescription({ type: "offer", sdp });
          await peer.setLocalDescription(await peer.createAnswer());
          await new Promise<void>((done) => { if (peer.iceGatheringState === "complete") done(); else { peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === "complete") done(); }; setTimeout(done, 3000); } });
          return peer.localDescription!.sdp;
        },
      };
    });
    await page.route("**/api/v1/voice/live", async (route) => {
      const body = route.request().postDataJSON();
      // Our own server handles the start for real; only the far end's answer is swapped in.
      const response = await route.fetch({ postData: JSON.stringify({ ...body, sdp: `v=0\r\ns=live-voice-test` }) });
      const json = await response.json();
      expect(json.data.sdp).toBe("v=0 stub answer");
      const sdp = await page.evaluate((offer) => (window as unknown as { far: { answer: (sdp: string) => Promise<string> } }).far.answer(offer), body.sdp);
      await route.fulfill({ response, json: { data: { ...json.data, sdp } } });
    });
    const say = (...events: unknown[]) => page.evaluate((list) => { const { far } = window as unknown as { far: { say: (event: unknown) => void } }; list.forEach((event) => far.say(event)); }, events);
    const sent = (type: string) => page.evaluate((wanted) => (window as unknown as { far: { sent: { type: string }[] } }).far.sent.filter((event) => event.type === wanted), type);
    const tone = (level: number) => page.evaluate((value) => { (window as unknown as { far: { tone: GainNode } }).far.tone.gain.value = value; }, level);

    await page.goto("/ai");
    const status = page.getByTestId("sekani-status");
    const transcript = page.getByTestId("sekani-transcript");
    await page.getByRole("button", { name: "Talk", exact: true }).click();
    await expect(status).toHaveText("I'm listening");

    await say({ type: "input_audio_buffer.committed", item_id: "u1" }, { type: "response.created", response: { id: "r1" } }, { type: "output_audio_buffer.started", response_id: "r1" }, { type: "response.output_audio_transcript.delta", response_id: "r1", delta: "I think we should " });
    await tone(0.5);
    await expect(status).toHaveText("Speaking");
    // Heard after the reply began, but shown before it.
    await say({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "What should we do first?" }, { type: "response.output_audio_transcript.done", response_id: "r1", transcript: "I think we should call Savanna first." },
      { type: "response.done", response: { id: "r1", status: "completed", output: [{ type: "message" }], usage: { input_token_details: { text_tokens: 10, audio_tokens: 10 }, output_token_details: { audio_tokens: 10 } } } });
    await expect(transcript).toContainText(/What should we do first\?[\s\S]*I think we should call Savanna first\./);
    await say({ type: "output_audio_buffer.stopped", response_id: "r1" });
    await tone(0);
    // Still on, with no press.
    await expect(status).toHaveText("I'm listening");

    // A change goes through our server, and waits for a press.
    const title = `Live task ${Date.now()}`;
    await say({ type: "response.created", response: { id: "r2" } }, { type: "response.done", response: { id: "r2", status: "completed", output: [{ type: "function_call", name: "create_task", call_id: "c1", arguments: JSON.stringify({ title }) }] } });
    const call = transcript.getByTestId("tool-call");
    await expect(call).toHaveAttribute("data-status", "AWAITING_CONFIRMATION");
    expect(await prisma.task.count({ where: { title } })).toBe(0);
    await expect.poll(async () => JSON.stringify(await sent("conversation.item.create"))).toContain("awaiting_confirmation");
    await expect.poll(async () => (await sent("response.create")).length).toBe(1);
    await call.getByRole("button", { name: "Confirm" }).click();
    await expect(call).toHaveAttribute("data-status", "EXECUTED");
    expect(await prisma.task.count({ where: { title } })).toBe(1);

    // Skip cuts it short and keeps listening.
    await say({ type: "response.created", response: { id: "r3" } }, { type: "response.output_audio_transcript.delta", response_id: "r3", delta: "And another thing" });
    await expect(status).toHaveText("Speaking");
    await page.getByRole("button", { name: "Skip" }).click();
    await expect.poll(async () => (await sent("response.cancel")).length).toBe(1);
    await expect(status).toHaveText("I'm listening");
    await say({ type: "response.done", response: { id: "r3", status: "cancelled", output: [] } });

    await page.getByLabel("Ask Sekani").fill("Typed while talking");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(async () => JSON.stringify(await sent("conversation.item.create"))).toContain("Typed while talking");

    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByRole("button", { name: "Talk", exact: true })).toBeVisible();
    await expect.poll(async () => (await prisma.agentRun.findFirst({ where: { input: "What should we do first?" } }))?.output).toContain("Typed while talking");
  });
});

test("the supervisor's globe drifts, and stays still for people who prefer less motion", async ({ page }) => {
  const picture = () => page.getByTestId("particle-globe").evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await login(page, ADMIN);
  await page.goto("/fundraising/agents");
  const first = await picture();
  await expect.poll(picture).not.toBe(first);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(page.getByTestId("particle-globe")).toBeVisible();
  await page.waitForTimeout(500);
  const still = await picture();
  await page.waitForTimeout(500);
  expect(await picture()).toBe(still);
});

test("an admin pauses every agent and changes the daily limit, and a team lead cannot", async ({ page, browser }) => {
  await login(page, ADMIN);
  await page.goto("/ai/agents");
  const controls = page.getByTestId("agent-controls");
  await expect(controls.getByTestId("agent-spend")).toContainText("of USD 1.00 spent on AI today");
  const sales = await asUser(browser, SALES);
  try {
    page.on("dialog", (dialog) => void dialog.accept());
    await controls.getByRole("button", { name: "Pause all agents" }).click();
    await expect(controls).toContainText("Paused");
    const refused = await sales.page.request.post("/api/v1/agents/crm/runs", { headers: ORIGIN, data: { message: "Hello" } });
    expect(refused.status()).toBe(409);
    expect(await refused.text()).toContain("All agents are paused");
    expect((await sales.page.request.put("/api/v1/agents/controls", { headers: ORIGIN, data: { paused: false } })).status()).toBe(403);
    await controls.getByRole("button", { name: "Resume all agents" }).click();
    await expect(controls.getByRole("button", { name: "Pause all agents" })).toBeVisible();
    expect((await sales.page.request.post("/api/v1/agents/crm/runs", { headers: ORIGIN, data: { message: "Hello" } })).status()).toBe(201);
    await controls.getByRole("button", { name: "Change daily limit" }).click();
    await page.getByLabel("Limit, USD").fill("12.50");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(controls.getByTestId("agent-spend")).toContainText("of USD 12.50");
  } finally {
    await prisma.companySetting.deleteMany({ where: { key: { in: ["agents.paused.all", "agents.daily_cap_usd"] } } });
    await sales.close();
  }
});

test("an address used only to look for weak spots leads nowhere, and an admin sees the watch", async ({ page }) => {
  for (const probe of ["/.env", "/wp-login.php", "/.git/config"]) expect((await page.request.get(probe)).status()).toBe(404);
  await login(page, ADMIN);
  await page.goto("/admin/audit");
  await expect(page.getByTestId("security-watch")).toContainText("Security");
  expect(await prisma.securityEvent.count({ where: { kind: "scanning" } })).toBeGreaterThan(0);
  await prisma.securityEvent.deleteMany();
});
