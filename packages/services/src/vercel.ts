import { badRequest, notConfigured } from "./errors";
import { configValue } from "./integration-config";

/**
 * Read and act on this app's own Vercel project, for the Deployments agent.
 *
 * The token, project and team are entered in Admin → Integrations (read with configValue, never process.env directly).
 * Reads are level 1. Redeploying and rolling back change what customers see, so the agent tools for them are level 3
 * and always go through approval by someone else.
 *
 * Build logs are written by whatever code was deployed, so they are data, never instructions: the agent is told so,
 * and anything that looks like a secret is masked before a log line leaves this file.
 */

export type Http = typeof fetch;
/** The override is for tests, like the payment gateways' base addresses. */
const api = () => process.env.VERCEL_BASE_URL || "https://api.vercel.com";

export type DeploymentSummary = {
  id: string;
  url: string | null;
  state: string;
  target: string;
  createdAt: string;
  readyAt: string | null;
  branch: string | null;
  commit: string | null;
  commitMessage: string | null;
  author: string | null;
  inspectorUrl: string | null;
};

function settings() {
  const token = configValue("VERCEL_TOKEN");
  const projectId = configValue("VERCEL_PROJECT_ID");
  if (!token || !projectId) throw notConfigured("Vercel is not set up. Add VERCEL_TOKEN and VERCEL_PROJECT_ID in Admin → Integrations");
  return { token, projectId, teamId: configValue("VERCEL_TEAM_ID") };
}

async function call<T>(http: Http, path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
  const { token, teamId } = settings();
  const query = new URLSearchParams({ ...(init.query ?? {}), ...(teamId ? { teamId } : {}) });
  const res = await http(`${api()}${path}${query.size ? `?${query}` : ""}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw notConfigured("Vercel refused the token. Check VERCEL_TOKEN (and VERCEL_TEAM_ID for a team project) in Admin → Integrations");
    if (res.status === 404) throw badRequest("Vercel could not find that project or deployment");
    throw badRequest(`Vercel error ${res.status}: ${json.error?.message ?? "unknown"}`);
  }
  return json as T;
}

type RawDeployment = {
  uid?: string; id?: string; url?: string | null; state?: string; readyState?: string; target?: string | null;
  created?: number; createdAt?: number; ready?: number; buildingAt?: number; inspectorUrl?: string | null; name?: string;
  meta?: Record<string, string | undefined>; creator?: { username?: string };
};

function summary(d: RawDeployment): DeploymentSummary {
  const meta = d.meta ?? {};
  return {
    id: d.uid ?? d.id ?? "",
    url: d.url ? `https://${d.url}` : null,
    state: d.state ?? d.readyState ?? "UNKNOWN",
    target: d.target ?? "preview",
    createdAt: new Date(d.created ?? d.createdAt ?? 0).toISOString(),
    readyAt: d.ready ? new Date(d.ready).toISOString() : null,
    branch: meta.githubCommitRef ?? null,
    commit: meta.githubCommitSha ? meta.githubCommitSha.slice(0, 7) : null,
    commitMessage: meta.githubCommitMessage ? meta.githubCommitMessage.split("\n")[0].slice(0, 200) : null,
    author: meta.githubCommitAuthorName ?? d.creator?.username ?? null,
    inspectorUrl: d.inspectorUrl ?? null,
  };
}

const deploymentId = (id: string) => {
  if (!/^dpl_[A-Za-z0-9]+$/.test(id)) throw badRequest("A deployment id looks like dpl_ followed by letters and numbers");
  return id;
};

export async function listDeployments(input: { limit?: number; state?: "ERROR" | "READY" | "BUILDING" | "CANCELED"; target?: "production" | "preview" } = {}, http: Http = fetch) {
  const { projectId } = settings();
  const query: Record<string, string> = { projectId, limit: String(Math.min(Math.max(input.limit ?? 10, 1), 20)) };
  if (input.state) query.state = input.state;
  if (input.target) query.target = input.target;
  const res = await call<{ deployments: RawDeployment[] }>(http, "/v6/deployments", { query });
  return res.deployments.map(summary);
}

/** One deployment, checked to belong to this project, so the agent can't be pointed at someone else's. */
async function ownDeployment(id: string, http: Http) {
  const { projectId } = settings();
  const d = await call<RawDeployment & { projectId?: string; errorMessage?: string; errorCode?: string }>(http, `/v13/deployments/${deploymentId(id)}`);
  if (d.projectId && d.projectId !== projectId) throw badRequest("That deployment belongs to another Vercel project");
  return d;
}

export async function getDeployment(id: string, http: Http = fetch) {
  const d = await ownDeployment(id, http);
  return { ...summary(d), errorCode: d.errorCode ?? null, errorMessage: d.errorMessage ? maskSecrets(d.errorMessage) : null };
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(sk|pk|rk)[-_](live|test|proj)?[-_]?[A-Za-z0-9_-]{16,}\b/g, // OpenAI, Stripe and similar keys
  /\b(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/g, // GitHub tokens
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key ids
  /\b[a-z]+:\/\/[^\s:@/]+:[^\s@/]+@/gi, // credentials inside a connection string
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, // JWTs
  /\b(Bearer)\s+[A-Za-z0-9._-]{16,}/g,
];

/** Masks anything that looks like a key, token or password before a log line is shown to anyone or to the model. */
export function maskSecrets(line: string) {
  return SECRET_PATTERNS.reduce((text, pattern) => text.replace(pattern, (match) => {
    const scheme = match.match(/^[a-z]+:\/\//i);
    return scheme ? `${scheme[0]}[hidden]@` : "[hidden]";
  }), line);
}

/**
 * The build log, newest last: the lines that matter for a failure are the errors and the end of the log.
 * Returns at most `lines` lines (default 80), with secrets masked.
 */
export async function buildLog(id: string, input: { lines?: number } = {}, http: Http = fetch) {
  const d = await ownDeployment(id, http);
  const events = await call<Array<{ type?: string; created?: number; text?: string; payload?: { text?: string; date?: number } }>>(http, `/v3/deployments/${deploymentId(id)}/events`, { query: { builds: "1", limit: "2000", direction: "backward" } });
  const all = events
    .map((e) => ({ at: e.created ?? e.payload?.date ?? 0, type: e.type ?? "stdout", text: (e.payload?.text ?? e.text ?? "").replace(/\u001b\[[0-9;]*m/g, "") }))
    .filter((e) => e.text.trim())
    .sort((a, b) => a.at - b.at);
  const max = Math.min(Math.max(input.lines ?? 80, 10), 200);
  // Errors first, so one near the start of a long log is never cut off; the end of the log fills what is left.
  const errors = all.filter((e) => e.type === "stderr" || /\b(error|failed|cannot|exception|not found|ERR!)\b/i.test(e.text)).slice(-Math.min(30, Math.floor(max / 2)));
  const rest = all.filter((e) => !errors.includes(e)).slice(-(max - errors.length));
  const picked = [...errors, ...rest].sort((x, y) => x.at - y.at);
  return {
    deployment: summary(d),
    errorMessage: d.errorMessage ? maskSecrets(d.errorMessage) : null,
    totalLines: all.length,
    lines: picked.map((e) => `${e.type === "stderr" ? "ERR " : ""}${maskSecrets(e.text).slice(0, 500)}`),
  };
}

/** Builds the same code again. Used when a build failed for a passing reason (a timeout, a registry outage). */
export async function redeploy(id: string, input: { target?: "production" | "preview" } = {}, http: Http = fetch) {
  const d = await ownDeployment(id, http);
  const created = await call<RawDeployment>(http, "/v13/deployments", {
    method: "POST",
    query: { forceNew: "1" },
    body: { name: d.name, deploymentId: deploymentId(id), target: input.target ?? (d.target === "production" ? "production" : undefined), meta: { action: "redeploy", requestedBy: "Notify OS Deployments agent" } },
  });
  return summary(created);
}

/** Makes an earlier, working deployment the live one again (Vercel's instant rollback). */
export async function promoteDeployment(id: string, http: Http = fetch) {
  const { projectId } = settings();
  const d = await ownDeployment(id, http);
  if ((d.state ?? d.readyState) !== "READY") throw badRequest("Only a deployment that built successfully (READY) can be made live");
  await call(http, `/v10/projects/${encodeURIComponent(projectId)}/promote/${deploymentId(id)}`, { method: "POST" });
  return { promoted: true, deployment: summary(d) };
}
