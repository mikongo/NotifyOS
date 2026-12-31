import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { z, ZodError, type ZodTypeAny } from "zod";
import { AccountingError } from "@services/accounting";
import { AppError, forbidden, rateLimited, unauthenticated } from "@services/errors";
import type { SessionUser } from "@services/identity";
import type { Permission } from "@services/permissions";
import { refreshConfig } from "@services/integration-config";
import { countingNotifications } from "@services/notifications";
import { hitRateLimit } from "@services/rate-limit";
import { hasPermission } from "@services/rbac";
import { databaseUpdateNeeded } from "@services/readiness";
import { ATTACKS, isBlocked, recordAttack, type AttackKind } from "@services/security-watch";
import { db } from "./db";
import { pushAfterResponse } from "./push";
import { getCurrentUser } from "./session";

/**
 * Every route handler under /api/v1 must be built with secured() or publicRoute(). tests/unit/route-guard.test.ts
 * fails the build if one is not, and tests/e2e/api-guard.spec.ts checks secured routes refuse anonymous callers.
 */

type RouteContext = { params: Promise<Record<string, string>> };
type Limit = { limit: number; windowSeconds: number; /** Counts this route on its own, not with every other route that needs the same permission. */ name?: string };

type Options<B extends ZodTypeAny | undefined, Q extends ZodTypeAny | undefined> = {
  body?: B;
  query?: Q;
  status?: number;
  rateLimit?: Limit;
  /** A public route: refusals here count towards this kind of attack. See security-watch.ts. */
  watch?: AttackKind;
};

type Parsed<S> = S extends ZodTypeAny ? z.infer<S> : undefined;

type BaseArgs<B, Q> = {
  req: NextRequest;
  body: Parsed<B>;
  query: Parsed<Q>;
  params: Record<string, string>;
  ip: string;
};

export function clientIp(req: NextRequest) {
  // Load balancers append the address they saw, so the last entry is the one a client cannot forge.
  return req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "unknown";
}

const CROSS_SITE = "Cross-site request refused";
/** Rejects cross-site browser requests. JSON-only bodies also force a CORS preflight, which we never approve. */
function assertSameOrigin(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  if (origin) {
    const allowed = process.env.AUTH_URL ? new URL(process.env.AUTH_URL).origin : req.nextUrl.origin;
    if (origin !== allowed) throw forbidden(CROSS_SITE);
  } else if (req.headers.get("sec-fetch-site") === "cross-site") {
    throw forbidden(CROSS_SITE);
  }
}

async function parse<B extends ZodTypeAny | undefined, Q extends ZodTypeAny | undefined>(req: NextRequest, options: Options<B, Q>) {
  let body: unknown;
  if (options.body) {
    if (!req.headers.get("content-type")?.includes("application/json")) {
      throw new AppError("unsupported_media_type", 415, "Send a JSON body with Content-Type: application/json");
    }
    const raw = await req.json().catch(() => { throw new AppError("bad_request", 400, "Body is not valid JSON"); });
    body = options.body.parse(raw);
  }
  const query = options.query ? options.query.parse(Object.fromEntries(req.nextUrl.searchParams)) : undefined;
  return { body: body as Parsed<B>, query: query as Parsed<Q> };
}

/** For a handler that needs a second permission, such as an action spanning two modules. */
export function requirePermission(user: SessionUser, permission: Permission) {
  if (!hasPermission(user, permission)) throw forbidden();
}

/** Refusals that can mean an attack. A wrong password never comes this way: see identity.ts. */
function attackIn(error: unknown, watch: AttackKind | undefined): AttackKind | null {
  if (!(error instanceof AppError)) return null;
  if (error.message === CROSS_SITE) return "cross-site";
  if (watch === "bad-key") return [401, 403, 404].includes(error.status) ? watch : null;
  return watch && error.status < 500 ? watch : null;
}

function errorResponse(error: unknown) {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: { code: "validation_failed", message: "Some fields are invalid", details: z.flattenError(error) } }, { status: 422 });
  }
  if (error instanceof AccountingError) {
    return NextResponse.json({ error: { code: "accounting_rule", message: error.message } }, { status: 400 });
  }
  if (error instanceof AppError) {
    const headers: Record<string, string> = {};
    const retry = (error.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (retry) headers["Retry-After"] = String(retry);
    return NextResponse.json({ error: { code: error.code, message: error.message, details: error.details } }, { status: error.status, headers });
  }
  // A table or column that is not there yet: the feature is live but its migration has not been run.
  if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022")) return errorResponse(databaseUpdateNeeded());
  // Log only the type and message: a full Prisma error can include query parameters.
  console.error("Unhandled API error:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown");
  return NextResponse.json({ error: { code: "internal_error", message: "Something went wrong" } }, { status: 500 });
}

function build<B extends ZodTypeAny | undefined, Q extends ZodTypeAny | undefined, A>(
  options: Options<B, Q>,
  prepare: (req: NextRequest, ip: string) => Promise<A>,
  handler: (args: BaseArgs<B, Q> & A) => Promise<unknown>,
) {
  return async (req: NextRequest, context: RouteContext) => {
    const ip = clientIp(req);
    try {
      assertSameOrigin(req);
      // Keys saved in Admin → Integrations, such as for payment webhooks that arrive without a session.
      await refreshConfig(db);
      const extra = await prepare(req, ip);
      const { body, query } = await parse(req, options);
      const params = await context.params;
      const notified = { created: 0 };
      // Set up first, so notifications saved before an error still go out.
      pushAfterResponse(() => notified.created > 0);
      const data = await countingNotifications(notified, () => handler({ req, body, query, params, ip, ...extra }));
      // A handler can return its own response, such as a file download.
      if (data instanceof Response) return data;
      if (options.status === 204) return new NextResponse(null, { status: 204 });
      return NextResponse.json({ data: data ?? null }, { status: options.status ?? 200 });
    } catch (error) {
      const attack = attackIn(error, options.watch);
      if (attack) {
        const told = { created: 0 };
        pushAfterResponse(() => told.created > 0);
        await countingNotifications(told, () => recordAttack(db, attack, ip));
      }
      return errorResponse(error);
    }
  };
}

/** Authenticated route. `permission` is required: use "authenticated" to state that any signed-in user may call it. */
export function secured<B extends ZodTypeAny | undefined = undefined, Q extends ZodTypeAny | undefined = undefined>(
  config: Options<B, Q> & { permission: Permission | "authenticated" },
  handler: (args: BaseArgs<B, Q> & { user: SessionUser }) => Promise<unknown>,
) {
  return build(config, async () => {
    const user = await getCurrentUser();
    if (!user) throw unauthenticated();
    if (config.permission !== "authenticated" && !hasPermission(user, config.permission)) throw forbidden();
    if (config.rateLimit) await limit(`api:${user.id}:${config.rateLimit.name ?? config.permission}`, config.rateLimit);
    return { user };
  }, handler);
}

/** The exact bytes of a provider's message, which is what its signature covers. Far larger than any real one is refused. */
export async function webhookBody(req: NextRequest, limit = 1_000_000) {
  if (Number(req.headers.get("content-length")) > limit) throw new AppError("too_large", 413, "Body is too large");
  const text = await req.text();
  if (text.length > limit) throw new AppError("too_large", 413, "Body is too large");
  return text;
}

/** Deliberately unauthenticated route. Rate limited by client IP. */
export function publicRoute<B extends ZodTypeAny | undefined = undefined, Q extends ZodTypeAny | undefined = undefined>(
  config: Omit<Options<B, Q>, "rateLimit"> & { rateLimit: Limit | "none"; bucket: string },
  handler: (args: BaseArgs<B, Q>) => Promise<unknown>,
) {
  return build({ ...config, rateLimit: undefined }, async (_req, ip) => {
    // Never where only reports are allowed: a payment provider has to get through.
    if (config.watch && ATTACKS[config.watch].blocks && await isBlocked(db, ip)) throw rateLimited(3600);
    if (config.rateLimit !== "none") await limit(`public:${config.bucket}:${ip}`, config.rateLimit);
    return {};
  }, handler);
}

async function limit(key: string, { limit: max, windowSeconds }: Limit) {
  await hitRateLimit(db, key, max, windowSeconds);
}
