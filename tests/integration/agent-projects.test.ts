import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { runAgent } from "../../packages/services/src/agent-runner";
import { getFunding, pursue, saveOpportunity } from "../../packages/services/src/fundraising";
import { loadSessionUser } from "../../packages/services/src/identity";
import { integrationStatuses } from "../../packages/services/src/integrations";
import { createCampaign } from "../../packages/services/src/marketing";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const TOKEN = "github-token-for-tests";
const FUNDING_TOKEN = "fundraising-token-for-tests";

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}

type Event = { type: string; [key: string]: unknown };
const says = (text: string): Event => ({ type: "agent.message", content: [{ type: "text", text }] });
const wants = (name: string, input: object, evaluated_permission: string | undefined = "allow"): Event => ({ type: "agent.custom_tool_use", name, input, evaluated_permission });
const idle = (type = "end_turn", more: object = {}): Event => ({ type: "session.status_idle", stop_details: null, stop_reason: { type, ...more } });
const failed = (type: string, retry = "terminal"): Event => ({ type: "session.error", error: { type, message: "x", retry_status: { type: retry } } });

/** Stands in for Anthropic's hosted sessions. Each script is one turn; a turn waits at a tool call until it is answered. */
function hosted(scripts: Event[][], files: { id: string; filename: string; created_at: string; bytes: Uint8Array }[] = []) {
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const sessions = new Map<string, { events: Event[]; queue: Event[]; cents: number; status: string }>();
  let ids = 0;
  const release = (session: { events: Event[]; queue: Event[]; cents: number; status: string }) => {
    session.status = "running";
    while (session.queue.length) {
      const event = { id: `evt_${++ids}`, processed_at: "2026-12-28T10:00:00Z", ...session.queue.shift()! } as Event;
      session.events.push(event);
      if (event.type === "agent.custom_tool_use") return;
      if (event.type === "session.status_idle") { session.status = "idle"; session.cents += 7; return; }
    }
  };
  const next = (session: Parameters<typeof release>[0]) => { session.queue = [...(scripts.shift() ?? [])]; release(session); };
  const view = (id: string) => { const s = sessions.get(id)!; return { id, type: "session", status: s.status, archived_at: null, usage: { input_tokens: s.cents * 10, output_tokens: s.cents, list_cost: { amount: String(s.cents), currency: "USD" } } }; };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method?.toUpperCase() ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    calls.push({ method, path: url.pathname, body });
    const [, , kind, id, sub] = url.pathname.split("/");
    if (kind === "environments") return json({ id: `env_${String(body.name).includes("-research-") ? "web" : "closed"}` });
    if (kind === "agents") return json({ id: "agent_1" });
    if (kind === "files" && !id) return json({ data: files.map(({ bytes, ...file }) => ({ ...file, size_bytes: bytes.length, type: "file" })), has_more: false });
    if (kind === "files") return new Response(new Uint8Array(files.find((file) => file.id === id)!.bytes));
    if (kind !== "sessions") return json({ error: { type: "not_found_error", message: "no" } }, 404);
    if (!id) {
      const created = `sesn_${sessions.size + 1}`;
      sessions.set(created, { events: [], queue: [], cents: 0, status: "idle" });
      next(sessions.get(created)!);
      return json(view(created));
    }
    const session = sessions.get(id);
    if (!session) return json({ error: { type: "not_found_error", message: "no" } }, 404);
    if (sub !== "events") return json(view(id));
    if (method === "GET") return json({ data: session.events, next_page: null });
    for (const event of body.events as Event[]) {
      if (event.type === "user.message") next(session);
      if (event.type === "user.custom_tool_result") release(session);
    }
    return json({ data: [] });
  });
  return { calls, sessions, of: (path: RegExp) => calls.filter((call) => call.method === "POST" && path.test(call.path)) };
}

const fast = { embedder: null, projectPollMs: 1 };
const ask = (user: Awaited<ReturnType<typeof actorFor>>, message: string, conversationId?: string, deps = {}, agentKey = "content-creator") => runAgent(prisma, user, { agentKey, message, conversationId }, undefined, { ...fast, ...deps });

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("MARKETING_REPO_URL", "https://github.com/example/marketing.git");
  vi.stubEnv("MARKETING_REPO_TOKEN", TOKEN);
  vi.stubEnv("FUNDRAISING_REPO_URL", "https://github.com/example/fundraising.git");
  vi.stubEnv("FUNDRAISING_REPO_TOKEN", FUNDING_TOKEN);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
afterAll(() => prisma.$disconnect());

describe("the marketing agents, run from the Marketing project", () => {
  it("opens the project, does the work with the person's permissions and records the cost", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const campaign = await createCampaign(prisma, admin, { name: "Launch", status: "ACTIVE" });
    const fake = hosted([[says("Reading the brand files."), wants("save_post_draft", { campaignId: campaign.id, title: "Exam week", channel: "LinkedIn", publishDate: "2027-02-01" }), says("Here is the post."), idle()]]);
    const run = await ask(admin, "Write a LinkedIn post");
    expect(run).toMatchObject({ status: "COMPLETED", output: "Here is the post.", costUsd: "0.070000", outputTokens: 7 });
    expect(run.toolCalls).toMatchObject([{ tool: "save_post_draft", status: "EXECUTED" }]);
    expect(await prisma.contentItem.count({ where: { title: "Exam week", status: "DRAFT" } })).toBe(1);

    const session = fake.of(/\/sessions$/)[0].body as { agent: { system: string; tools: { type: string; name?: string; configs?: { name: string }[] }[] }; resources: object[]; budget: object };
    expect(session.resources).toEqual([{ type: "github_repository", url: "https://github.com/example/marketing", mount_path: "/workspace/marketing", authorization_token: TOKEN }]);
    expect(session.budget).toEqual({ type: "limit", max_list_cost: { amount: "100", currency: "USD" } });
    expect(session.agent.system).toContain("/workspace/marketing/.claude/agents/content-creator.md");
    // The marketing instructions written into Notify OS are not used once the project is.
    expect(session.agent.system).not.toContain("You work in the marketing team of Notify Labs");
    expect(session.agent.tools[0].configs!.map((item) => item.name)).toEqual(["read", "glob", "grep", "write", "edit"]);
    expect(fake.of(/\/environments$/)[0].body).toMatchObject({ config: { networking: { type: "limited", allowed_hosts: ["fonts.googleapis.com", "fonts.gstatic.com"] } } });
  });

  it("gives each agent only the abilities its work needs", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const agents = ["campaign-strategist", "content-creator", "creative-designer", "data-analyst", "market-researcher"];
    const fake = hosted(agents.map(() => [says("Hello."), idle()]));
    for (const key of agents) await ask(admin, "Hi", undefined, {}, key);
    const made = fake.of(/\/sessions$/).map(({ body }) => {
      const { agent, environment_id } = body as { environment_id: string; agent: { system: string; tools: { name?: string; configs?: { name: string }[] }[] } };
      return { system: agent.system, environment: environment_id, extra: agent.tools[0].configs!.map((item) => item.name).slice(5), tools: agent.tools.slice(1).map((item) => item.name) };
    });
    made.forEach((session, index) => expect(session.system).toContain(`.claude/agents/${agents[index]}.md`));
    expect(made.map(({ environment, extra }) => [environment, ...extra])).toEqual([["env_closed"], ["env_closed"], ["env_closed", "bash"], ["env_closed", "bash"], ["env_web", "web_search", "web_fetch"]]);
    expect(made.map(({ tools }) => tools.includes("save_design_image"))).toEqual([false, false, true, true, false]);
    // The one that opens web pages cannot read company documents.
    expect(made.map(({ tools }) => tools.includes("search_documents"))).toEqual([true, true, true, true, false]);
  });

  it("brings the newest finished image into Documents, and refuses a file that is not an image", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const campaign = await createCampaign(prisma, admin, { name: "Launch", status: "ACTIVE" });
    const png = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    const files = [{ id: "file_1", filename: "post.png", created_at: "2026-12-28T10:00:00Z", bytes: new TextEncoder().encode("not an image") }, { id: "file_2", filename: "post.png", created_at: "2026-12-28T10:05:00Z", bytes: png },
      { id: "file_3", filename: "fake.png", created_at: "2026-12-28T10:05:00Z", bytes: new TextEncoder().encode("<script>") }];
    const save = (filename: string) => wants("save_design_image", { campaignId: campaign.id, title: "Launch post", filename });
    hosted([[save("post.png"), save("fake.png"), save("missing.png"), save("../secret.png"), says("Saved."), idle()]], files);
    const run = await ask(admin, "Design it", undefined, {}, "creative-designer");
    expect(run.toolCalls.map((call) => call.status)).toEqual(["EXECUTED", "FAILED", "FAILED", "FAILED"]);
    const documents = await prisma.document.findMany({ include: { versions: true } });
    expect(documents).toMatchObject([{ title: "Launch post", category: "Marketing design", versions: [{ filename: "post.png", mimeType: "image/png" }] }]);
  });

  it("keeps one session for a conversation, reuses the setup and counts only the new cost", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const fake = hosted([[says("First."), idle()], [says("Second."), idle()], [says("Other."), idle()]]);
    const first = await ask(admin, "One");
    expect(await ask(admin, "Two", first.conversationId)).toMatchObject({ output: "Second.", costUsd: "0.070000" });
    expect(fake.of(/\/sessions$/)).toHaveLength(1);
    // Another person sending the same conversation id gets a session of their own.
    const other = await actorFor("other@example.test", ["SUPER_ADMIN"]);
    expect((await ask(other, "Hi", first.conversationId)).output).toBe("Other.");
    expect(fake.of(/\/sessions$/)).toHaveLength(2);
    expect(JSON.stringify(fake.of(/\/sessions$/)[1].body)).not.toContain("First.");
    expect(fake.of(/\/environments$/)).toHaveLength(2);
  });

  it("never lets the hosted agent do more than the person may", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const campaign = await createCampaign(prisma, admin, { name: "Launch", status: "ACTIVE" });
    const member = await actorFor("reader@example.test", ["MARKETING"]);
    const reader = { ...member, roles: [{ name: "READER", permissions: ["agents.use", "marketing.read"] }] };
    const fake = hosted([[wants("save_post_draft", { campaignId: campaign.id, title: "Sneaky" }), says("I could not."), idle()]]);
    const run = await ask(reader, "Save it");
    expect(run.toolCalls).toMatchObject([{ status: "DENIED" }]);
    expect(await prisma.contentItem.count()).toBe(0);
    expect(JSON.stringify(fake.of(/\/sessions$/)[0].body)).not.toContain('"save_post_draft"');
  });

  it("runs a call once, and only when Anthropic allows it", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const campaign = await createCampaign(prisma, admin, { name: "Launch", status: "ACTIVE" });
    const fake = hosted([[wants("save_post_draft", { campaignId: campaign.id, title: "Once" }), idle("requires_action", { event_ids: ["evt_1"] }), says("Done."), idle()]]);
    // The stand-in stops at "requires_action" as well, so let it go on.
    const original = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await original(input, init);
      const session = fake.sessions.get("sesn_1");
      if (session?.events.at(-1)?.type === "session.status_idle" && session.queue.length) { session.events.push({ id: "evt_m", ...session.queue.shift()! } as Event, { id: "evt_i", ...session.queue.shift()! } as Event); }
      return response;
    });
    expect((await ask(admin, "Save it")).output).toBe("Done.");
    expect(await prisma.contentItem.count({ where: { title: "Once" } })).toBe(1);
    const denied = hosted([[wants("save_post_draft", { campaignId: campaign.id, title: "Refused" }, "deny")]]);
    await expect(ask(admin, "Save it", undefined, { projectDeadlineMs: 50 })).rejects.toMatchObject({ code: "agent_timeout" });
    expect(await prisma.contentItem.count({ where: { title: "Refused" } })).toBe(0);
    expect(denied.of(/\/events$/).at(-1)!.body).toEqual({ events: [{ type: "user.interrupt" }] });
  });

  it("says when the project cannot be opened, shows no answer and starts afresh next time", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const fake = hosted([[failed("repository_authentication_error"), says("I guessed."), idle()], [says("Now it works."), idle()]]);
    const conversationId = crypto.randomUUID();
    await expect(ask(admin, "Write", conversationId)).rejects.toThrow("could not be opened on GitHub");
    expect(await prisma.agentRun.findFirstOrThrow()).toMatchObject({ status: "FAILED", output: null });
    expect((await ask(admin, "Write", conversationId)).output).toBe("Now it works.");
    expect(fake.of(/\/sessions$/)).toHaveLength(2);
  });

  it("stops at the spending limit, then carries the conversation into a fresh session", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    const fake = hosted([[says("A post."), idle()], [idle("budget_reached")], [says("Shorter."), idle()]]);
    const first = await ask(admin, "Write a post");
    await expect(ask(admin, "Shorter", first.conversationId)).rejects.toThrow("spending limit");
    expect((await ask(admin, "Shorter", first.conversationId)).output).toBe("Shorter.");
    expect(JSON.stringify(fake.of(/\/sessions$/)[1].body.initial_events)).toContain("You replied: A post.");
  });

  it("refuses a second request while the first is still running", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    hosted([[says("First."), idle()]]);
    const first = await ask(admin, "One");
    await prisma.agentRun.updateMany({ data: { status: "RUNNING" } });
    await expect(ask(admin, "Two", first.conversationId)).rejects.toMatchObject({ status: 409 });
  });

  it("uses the built-in agent until the project is connected, and never shows the token", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    expect(JSON.stringify(integrationStatuses())).not.toContain(TOKEN);
    vi.stubEnv("MARKETING_REPO_TOKEN", "");
    const paths: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      paths.push(new URL(url).pathname);
      return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", content: [{ type: "text", text: "Built in." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { "Content-Type": "application/json" } });
    });
    expect((await ask(admin, "Hi")).output).toBe("Built in.");
    expect(paths).toEqual(["/v1/messages"]);
  });
});

describe("the fundraising agents, run from the Fundraising project", () => {
  const grant = { name: "Example Grant", kind: "GRANT" as const, organiser: "Example Foundation", officialLink: "https://example.org/grant" };
  type Session = { environment_id: string; resources: object[]; agent: { system: string; tools: { name?: string; configs?: { name: string }[] }[] } };

  it("opens its own project, follows the right playbook and gives each agent only what its work needs", async () => {
    const owner = await actorFor("owner@example.test", ["FUNDRAISING"]);
    const agents = [["opportunity-scout", "scout"], ["opportunity-analyst", "analyst"], ["winning-strategist", "strategist"], ["application-writer", "writer"], ["applications-coordinator", "coordinator"]];
    const fake = hosted(agents.map(() => [says("Hello."), idle()]));
    for (const [key] of agents) await ask(owner, "Hi", undefined, {}, key);
    const made = fake.of(/\/sessions$/).map((call) => call.body as Session);
    made.forEach(({ resources, agent }, index) => {
      expect(resources).toEqual([{ type: "github_repository", url: "https://github.com/example/fundraising", mount_path: "/workspace/fundraising", authorization_token: FUNDING_TOKEN }]);
      expect(agent.system).toContain(`/workspace/fundraising/playbooks/${agents[index][1]}.md`);
      // The instructions written into Notify OS are not used once the project is.
      expect(agent.system).not.toContain("You work in the fundraising and events team");
      const tools = agent.tools.slice(1).map((item) => item.name);
      const web = index < 3;
      expect(agent.tools[0].configs!.map((item) => item.name).slice(5)).toEqual(web ? ["web_search", "web_fetch"] : []);
      expect([tools.includes("search_documents"), tools.includes("application_emails")]).toEqual([!web, !web]);
      expect(tools).toContain("funding_context");
    });
    expect(made.map((session) => session.environment_id)).toEqual(["env_web", "env_web", "env_web", "env_closed", "env_closed"]);
  });

  it("saves drafts in Notify OS, but only once a person has chosen to pursue", async () => {
    const owner = await actorFor("owner@example.test", ["FUNDRAISING"]);
    const { id } = await saveOpportunity(prisma, owner, grant);
    const draft = () => wants("save_funding_draft", { opportunityId: id, text: "Our answer" });
    hosted([[draft(), says("Not yet."), idle()], [draft(), says("Saved."), idle()]]);
    const early = await ask(owner, "PURSUE. Write it", undefined, {}, "application-writer");
    expect(early.toolCalls).toMatchObject([{ status: "FAILED" }]);
    await pursue(prisma, owner, id, { ownerId: owner.id });
    await ask(owner, "Write it", early.conversationId, {}, "application-writer");
    expect(await getFunding(prisma, id)).toMatchObject({ status: "PREPARING", drafts: [{ version: 1, text: "Our answer" }] });
  });

  it("keeps the two projects apart: one can be connected without the other", async () => {
    const admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
    expect(JSON.stringify(integrationStatuses())).not.toContain(FUNDING_TOKEN);
    const fake = hosted([[says("Funding."), idle()], [says("Marketing."), idle()], [failed("repository_authentication_error"), idle()]]);
    await ask(admin, "Hi", undefined, {}, "application-writer");
    await ask(admin, "Hi");
    expect(fake.of(/\/environments$/)).toHaveLength(4);
    const [funding, marketing] = fake.of(/\/sessions$/).map((call) => JSON.stringify(call.body));
    expect(funding).not.toContain(TOKEN);
    expect(marketing).not.toContain(FUNDING_TOKEN);
    await expect(ask(admin, "Hi", undefined, {}, "opportunity-scout")).rejects.toThrow("The Fundraising project could not be opened on GitHub");
    vi.stubEnv("FUNDRAISING_REPO_TOKEN", "");
    const paths: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      paths.push(new URL(url).pathname);
      return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", content: [{ type: "text", text: "Built in." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { "Content-Type": "application/json" } });
    });
    expect((await ask(admin, "Hi", undefined, {}, "application-writer")).output).toBe("Built in.");
    expect(paths).toEqual(["/v1/messages"]);
  });
});
