import type { PrismaClient } from "@prisma/client";
import { AGENT_DEFINITIONS, type Team } from "./agent-registry";
import { audit } from "./audit";
import { claudeConfigured, isClaudeModel } from "./claude";
import { CONTENT_PUBLISH } from "./content-approval";
import type { AuthUser } from "./rbac";

/** What the Supervisor board shows. Every number is counted from saved records; nothing is estimated or made up. */

/** Midnight in Nairobi, as a UTC time. */
const startOfNairobiDay = (now: Date) => { const local = new Date(now.getTime() + 3 * 3_600_000); return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 3 * 3_600_000); };

const pauseKey = (team: Team) => `agents.paused.${team}`;

export async function teamPaused(db: PrismaClient, team: Team) {
  return (await db.companySetting.findUnique({ where: { key: pauseKey(team) } }))?.value === "true";
}

export async function setTeamPaused(db: PrismaClient, actor: AuthUser, team: Team, paused: boolean) {
  await db.$transaction(async (tx) => {
    const value = String(paused);
    await tx.companySetting.upsert({ where: { key: pauseKey(team) }, update: { value }, create: { key: pauseKey(team), value } });
    await audit(tx, { actorId: actor.id, action: paused ? "agents.team_pause" : "agents.team_resume", entity: "CompanySetting", entityId: pauseKey(team) });
  });
}

export type BoardStatus = "working" | "needs-you" | "ready" | "off" | "paused";
export type BoardAgent = { key: string; status: BoardStatus; activity: string; queue: number; done: number };
export type Board = { agents: BoardAgent[]; paused: boolean; autopilot: boolean | null; connected: boolean; stats: { working: number; saved: number; inFlight: number; needsYou: number } };

type Waiting = Record<string, { queue: number; needsYou: number; note?: string }>;

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

async function marketingWaiting(db: PrismaClient): Promise<{ waiting: Waiting; inFlight: number }> {
  const [pending, inFlight] = await Promise.all([
    db.approvalRequest.findMany({ where: { action: CONTENT_PUBLISH, status: "PENDING" }, select: { id: true } }),
    db.contentItem.count({ where: { status: { in: ["IDEA", "DRAFT"] } } }),
  ]);
  const logs = pending.length ? await db.auditLog.findMany({ where: { action: { startsWith: "marketing_agent." }, OR: pending.map((p) => ({ meta: { path: ["approvalId"], equals: p.id } })) }, select: { meta: true } }) : [];
  const waiting: Waiting = {};
  for (const log of logs) {
    const key = (log.meta as { agent?: string }).agent ?? "";
    const n = (waiting[key]?.needsYou ?? 0) + 1;
    waiting[key] = { queue: n, needsYou: n, note: `${plural(n, "post")} waiting for approval` };
  }
  return { waiting, inFlight };
}

export async function teamBoard(db: PrismaClient, viewer: AuthUser, team: Team, now = new Date()): Promise<Board> {
  const definitions = AGENT_DEFINITIONS.filter((a) => a.team === team);
  const keys = definitions.map((a) => a.key);
  const today = startOfNairobiDay(now);
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const [agents, running, done, saved, paused, own] = await Promise.all([
    db.agent.findMany({ where: { key: { in: keys } }, select: { key: true, enabled: true, model: true } }),
    // A run that never finished is not "working": the runner stops after three minutes.
    db.agentRun.findMany({ where: { status: "RUNNING", startedAt: { gte: new Date(now.getTime() - 5 * 60_000) }, agent: { key: { in: keys } } }, orderBy: { startedAt: "desc" }, select: { userId: true, input: true, agent: { select: { key: true } } } }),
    db.agentRun.findMany({ where: { status: "COMPLETED", startedAt: { gte: today }, agent: { key: { in: keys } } }, select: { agent: { select: { key: true } } } }),
    db.agentToolCall.count({ where: { status: "EXECUTED", level: { gte: 2 }, createdAt: { gte: week }, run: { agent: { key: { in: keys } } } } }),
    teamPaused(db, team),
    marketingWaiting(db),
  ]);
  // Null where the team has nothing that can start on its own.
  const autopilot = null;
  const connected = agents.every((a) => !isClaudeModel(a.model)) || claudeConfigured();

  const rows: BoardAgent[] = definitions.map(({ key, description }) => {
    const run = running.find((r) => r.agent.key === key);
    const wait = own.waiting[key] ?? { queue: 0, needsYou: 0 };
    const agent = agents.find((a) => a.key === key);
    const status: BoardStatus = paused ? "paused" : agent?.enabled === false ? "off" : run ? "working" : wait.needsYou > 0 ? "needs-you" : connected ? "ready" : "off";
    // Another person's words stay theirs, as on the run history.
    const activity = run ? (run.userId === viewer.id ? run.input.slice(0, 90) : "Working on a request") : wait.note ?? description;
    return { key, status, activity, queue: wait.queue, done: done.filter((d) => d.agent.key === key).length };
  });

  return {
    agents: rows, paused, autopilot, connected,
    stats: { working: rows.filter((r) => r.status === "working").length, saved, inFlight: own.inFlight, needsYou: Object.values(own.waiting).reduce((sum, w) => sum + w.needsYou, 0) },
  };
}
