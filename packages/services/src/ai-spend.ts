import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { embeddingsConfigured, EMBEDDING_MODEL, openAiEmbedder, type Embedder } from "./embeddings";
import { AppError, conflict } from "./errors";
import { MODEL_PRICES } from "./openai";
import type { AuthUser } from "./rbac";
import { databaseReady } from "./readiness";
import { nairobiIsoDay } from "./sekani-voice";

/**
 * What the company may spend on AI in one Nairobi day, and the switch that stops every agent. Both are checked in code
 * before each request to a model, so no agent, prompt or screen can go round them.
 */
const CAP_KEY = "agents.daily_cap_usd";
const PAUSE_KEY = "agents.paused.all";
export const DEFAULT_DAILY_CAP_USD = "1.00";
export const ALL_PAUSED = "All agents are paused. An admin can resume them under Sekani, Agents and usage";

export type SpendKind = "read-aloud" | "transcription" | "search-text";

/** Losing a cost record must never lose the work it paid for, but it is reported. */
export async function recordSpend(db: PrismaClient, kind: SpendKind, model: string, costUsd: string) {
  try {
    if (!await databaseReady(db, "safety")) return;
    await db.aiSpend.create({ data: { kind, model, costUsd } });
  } catch (error) {
    console.error("Could not record an AI cost:", error instanceof Error ? error.name : "unknown");
  }
}

const dayStart = (now: Date) => new Date(`${nairobiIsoDay(now)}T00:00:00+03:00`);
const dearest = (side: "input" | "output") => Decimal.max(...Object.values(MODEL_PRICES).map((price) => price[side]));

/** A run on a model with no known price is counted at the dearest price we know, so it can never slip under the cap. */
export async function spentToday(db: PrismaClient, now = new Date()) {
  const since = { gte: dayStart(now) };
  const [runs, unpriced, other] = await Promise.all([
    db.agentRun.aggregate({ where: { startedAt: since }, _sum: { costUsd: true } }),
    db.agentRun.aggregate({ where: { startedAt: since, costUsd: null }, _sum: { inputTokens: true, outputTokens: true } }),
    databaseReady(db, "safety").then((ready) => (ready ? db.aiSpend.aggregate({ where: { createdAt: since }, _sum: { costUsd: true } }) : null)),
  ]);
  return new Decimal(runs._sum.costUsd?.toString() ?? "0").plus(other?._sum?.costUsd?.toString() ?? "0")
    .plus(dearest("input").times(unpriced._sum.inputTokens ?? 0).plus(dearest("output").times(unpriced._sum.outputTokens ?? 0)).dividedBy(1_000_000));
}

const setting = async (db: PrismaClient, key: string) => (await db.companySetting.findUnique({ where: { key } }))?.value;
export const dailyCap = async (db: PrismaClient) => (await setting(db, CAP_KEY)) ?? DEFAULT_DAILY_CAP_USD;
export const agentsPaused = async (db: PrismaClient) => (await setting(db, PAUSE_KEY)) === "true";

export async function withinDailyCap(db: PrismaClient, now = new Date()) {
  const [spent, cap] = await Promise.all([spentToday(db, now), dailyCap(db)]);
  return spent.lt(cap);
}

/** Whole US cents left today, never less than one. A session billed elsewhere is given no more than this. */
export async function centsLeftToday(db: PrismaClient) {
  const [spent, cap] = await Promise.all([spentToday(db), dailyCap(db)]);
  return Decimal.max(1, new Decimal(cap).minus(spent).times(100).floor()).toNumber();
}

export async function assertWithinDailyCap(db: PrismaClient) {
  if (!await withinDailyCap(db)) throw new AppError("daily_cap", 409, `Today's AI spending limit of USD ${await dailyCap(db)} has been reached. It starts again at midnight in Nairobi, or an admin can raise it`);
}

/** Before every request to a model on an agent's behalf. */
export async function assertAgentsMayRun(db: PrismaClient) {
  if (await agentsPaused(db)) throw conflict(ALL_PAUSED);
  await assertWithinDailyCap(db);
}

/** Why agents have to stop now, or null. */
export async function reasonToStop(db: PrismaClient) {
  return assertAgentsMayRun(db).then(() => null, (error: unknown) => {
    if (error instanceof AppError) return error.message;
    throw error;
  });
}

export async function agentControls(db: PrismaClient) {
  const [paused, spent, cap] = await Promise.all([agentsPaused(db), spentToday(db), dailyCap(db)]);
  return { paused, spentUsd: spent.toFixed(2), dailyCapUsd: cap, reached: spent.gte(cap) };
}

export async function setAgentControls(db: PrismaClient, actor: AuthUser, input: { paused?: boolean; dailyCapUsd?: string }) {
  const save = async (key: string, value: string, action: string) => db.$transaction(async (tx) => {
    const before = await tx.companySetting.findUnique({ where: { key } });
    await tx.companySetting.upsert({ where: { key }, update: { value }, create: { key, value } });
    await audit(tx, { actorId: actor.id, action, entity: "CompanySetting", entityId: key, meta: { from: before?.value ?? null, to: value } });
  });
  if (input.paused !== undefined) await save(PAUSE_KEY, String(input.paused), input.paused ? "agents.pause_all" : "agents.resume_all");
  if (input.dailyCapUsd !== undefined) await save(CAP_KEY, new Decimal(input.dailyCapUsd).toFixed(2), "agents.daily_cap");
  return agentControls(db);
}

/** USD per million tokens, from OpenAI's pricing page on 2026-12-31. */
const EMBEDDING_PRICE = "0.02";

/** Prepares text for search within the daily cap, and records what it cost. */
export function meteredEmbedder(db: PrismaClient): Embedder {
  return async (texts) => {
    await assertWithinDailyCap(db);
    let tokens = 0;
    try {
      return await openAiEmbedder(fetch, (used) => { tokens += used; })(texts);
    } finally {
      if (tokens) await recordSpend(db, "search-text", EMBEDDING_MODEL, new Decimal(EMBEDDING_PRICE).times(tokens).dividedBy(1_000_000).toFixed(8));
    }
  };
}

/** For Sekani's memory. Null when embeddings are off or there is no OpenAI key. */
export const memoryEmbedder = (db: PrismaClient): Embedder | null => (embeddingsConfigured() ? meteredEmbedder(db) : null);

const CUT_OFF_MS = 15 * 60_000;
/** A run whose server stopped can never say so itself. Nothing runs this long, so it is recorded as failed, never left as running. */
export async function closeInterruptedRuns(db: PrismaClient, now = new Date()) {
  const { count } = await db.agentRun.updateMany({
    where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - CUT_OFF_MS) } },
    data: { status: "FAILED", error: "This run was cut off before it finished. Check what it saved before asking again", finishedAt: now },
  });
  return count;
}
