import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolsFor } from "../../packages/services/src/agent-runner";
import { findTool } from "../../packages/services/src/agent-tools";
import { resetConfigCache } from "../../packages/services/src/integration-config";
import { integrationStatuses } from "../../packages/services/src/integrations";
import { ROLE_PERMISSIONS } from "../../packages/services/src/permissions";
import { buildLog, getDeployment, listDeployments, maskSecrets, promoteDeployment, redeploy } from "../../packages/services/src/vercel";

const userWith = (role: keyof typeof ROLE_PERMISSIONS) => ({ id: "1", roles: [{ name: role, permissions: [...ROLE_PERMISSIONS[role]] }] });

const failed = {
  uid: "dpl_bad1", name: "notifyos", projectId: "prj_1", url: "notifyos-bad.vercel.app", state: "ERROR", target: "production", created: 1_797_000_000_000,
  errorMessage: "Command \"npm run build\" exited with 1",
  meta: { githubCommitRef: "main", githubCommitSha: "abcdef1234567", githubCommitMessage: "Add reports\n\nmore", githubCommitAuthorName: "Amina" },
};
const good = { ...failed, uid: "dpl_good1", state: "READY", errorMessage: undefined };

/** A fake Vercel: answers by path and records every request. */
function vercel(routes: Record<string, unknown>) {
  const calls: Array<{ method: string; url: string; body?: unknown; auth: string }> = [];
  const http = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ method: init.method ?? "GET", url: input, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: (init.headers as Record<string, string>).Authorization });
    const key = `${init.method ?? "GET"} ${url.pathname}`;
    const status = key in routes ? 200 : 404;
    return new Response(JSON.stringify(routes[key] ?? { error: { message: "missing" } }), { status });
  }) as unknown as typeof fetch;
  return { http, calls };
}

beforeEach(() => {
  vi.stubEnv("VERCEL_TOKEN", "tok_test");
  vi.stubEnv("VERCEL_PROJECT_ID", "prj_1");
  vi.stubEnv("VERCEL_TEAM_ID", "team_1");
  resetConfigCache();
});
afterEach(() => vi.unstubAllEnvs());

describe("Vercel connection", () => {
  it("says what to set when it is not configured, without calling Vercel", async () => {
    vi.stubEnv("VERCEL_TOKEN", "");
    const { http, calls } = vercel({});
    await expect(listDeployments({}, http)).rejects.toMatchObject({ status: 503, message: expect.stringContaining("VERCEL_TOKEN") });
    expect(calls).toHaveLength(0);
  });

  it("lists this project's deployments with the team and token, and tidies the commit", async () => {
    const { http, calls } = vercel({ "GET /v6/deployments": { deployments: [failed] } });
    const [d] = await listDeployments({ state: "ERROR", limit: 500 }, http);
    expect(d).toMatchObject({ id: "dpl_bad1", url: "https://notifyos-bad.vercel.app", state: "ERROR", branch: "main", commit: "abcdef1", commitMessage: "Add reports", author: "Amina" });
    const url = new URL(calls[0].url);
    expect(url.searchParams.get("projectId")).toBe("prj_1");
    expect(url.searchParams.get("teamId")).toBe("team_1");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(calls[0].auth).toBe("Bearer tok_test");
  });

  it("refuses a deployment from another project", async () => {
    const { http } = vercel({ "GET /v13/deployments/dpl_x": { ...good, projectId: "prj_other" } });
    await expect(getDeployment("dpl_x", http)).rejects.toMatchObject({ status: 400 });
    await expect(getDeployment("../../v9/projects", http)).rejects.toMatchObject({ status: 400 });
  });

  it("shows the error lines and the end of the log, with secrets masked", async () => {
    const noise = Array.from({ length: 300 }, (_, i) => ({ type: "stdout", created: i, payload: { text: `step ${i}` } }));
    const events = [...noise,
      { type: "stderr", created: 5, payload: { text: "\u001b[31mError: Cannot find module './reports'\u001b[0m" } },
      { type: "stdout", created: 301, payload: { text: "DATABASE_URL=postgresql://app:s3cretPass@db.example.com/x" } },
      { type: "stdout", created: 302, payload: { text: "key sk-proj-abcdefghijklmnopqrstuvwx" } },
    ];
    const { http } = vercel({ "GET /v13/deployments/dpl_bad1": failed, "GET /v3/deployments/dpl_bad1/events": events });
    const log = await buildLog("dpl_bad1", { lines: 40 }, http);
    expect(log.totalLines).toBe(303);
    expect(log.lines.length).toBeLessThanOrEqual(40);
    expect(log.lines).toContain("ERR Error: Cannot find module './reports'");
    const all = log.lines.join("\n");
    expect(all).not.toContain("s3cretPass");
    expect(all).not.toContain("sk-proj-abcdefghijklmnopqrstuvwx");
    expect(all).toContain("postgresql://[hidden]@db.example.com/x");
  });

  it("masks the usual kinds of key", () => {
    expect(maskSecrets("ghp_abcdefghijklmnopqrstuvwxyz012345")).toBe("[hidden]");
    expect(maskSecrets("AKIAABCDEFGHIJKLMNOP")).toBe("[hidden]");
    expect(maskSecrets("plain text stays")).toBe("plain text stays");
  });

  it("redeploys the same code to the same target", async () => {
    const { http, calls } = vercel({ "GET /v13/deployments/dpl_bad1": failed, "POST /v13/deployments": { ...failed, uid: "dpl_new1", state: "QUEUED" } });
    const d = await redeploy("dpl_bad1", {}, http);
    expect(d.id).toBe("dpl_new1");
    expect(calls[1].body).toMatchObject({ name: "notifyos", deploymentId: "dpl_bad1", target: "production" });
  });

  it("rolls back only to a deployment that built", async () => {
    const broken = vercel({ "GET /v13/deployments/dpl_bad1": failed });
    await expect(promoteDeployment("dpl_bad1", broken.http)).rejects.toMatchObject({ status: 400 });
    expect(broken.calls.some((c) => c.method === "POST")).toBe(false);
    const ok = vercel({ "GET /v13/deployments/dpl_good1": good, "POST /v10/projects/prj_1/promote/dpl_good1": {} });
    await expect(promoteDeployment("dpl_good1", ok.http)).resolves.toMatchObject({ promoted: true });
  });

  it("explains a refused token", async () => {
    const http = (async () => new Response(JSON.stringify({ error: { message: "forbidden" } }), { status: 403 })) as unknown as typeof fetch;
    await expect(listDeployments({}, http)).rejects.toMatchObject({ message: expect.stringContaining("VERCEL_TOKEN") });
  });
});

describe("Deployments agent", () => {
  it("reads freely, but redeploy and rollback need approval and deployments.manage", () => {
    const names = (role: keyof typeof ROLE_PERMISSIONS, level = 3) => toolsFor("deployments", level, userWith(role)).map((t) => t.name);
    expect(names("FOUNDER_DIRECTOR")).toEqual(expect.arrayContaining(["list_deployments", "deployment_build_log", "redeploy", "rollback_production"]));
    expect(names("FOUNDER_DIRECTOR", 1)).not.toContain("redeploy");
    expect(names("FINANCE").some((n) => n.startsWith("deploy") || n === "redeploy" || n === "list_deployments")).toBe(false);
    for (const name of ["redeploy", "rollback_production"]) expect(findTool(name)!.level).toBe(3);
  });

  it("appears on the Integrations screen without revealing the token", () => {
    const entry = integrationStatuses().find((e) => e.key === "vercel")!;
    expect(entry.configured).toBe(true);
    expect(JSON.stringify(entry)).not.toContain("tok_test");
    expect(entry.fields.find((f) => f.name === "VERCEL_PROJECT_ID")!.value).toBe("prj_1");
  });
});
