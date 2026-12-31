import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { z } from "zod";
import { endSession, startSession } from "@services/activity";
import { removeSessionDevices } from "@services/push-devices";
import { countingNotifications } from "@services/notifications";
import { authenticateCredentials, authorizeGoogleSignIn, LoginError } from "@services/identity";
import { AppError } from "@services/errors";
import { configValue, refreshConfig } from "@services/integration-config";
import { db } from "@/lib/server/db";
import { pushAfterResponse } from "@/lib/server/push";

declare module "next-auth" {
  interface User { sessionVersion?: number }
  interface Session { sessionVersion: number; sid?: string }
}

class LoginFailed extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

export const googleConfigured = () => Boolean(configValue("GOOGLE_CLIENT_ID") && configValue("GOOGLE_CLIENT_SECRET"));

const credentialsSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(1024), totp: z.string().max(10).optional() });

// Built per request, so Google keys saved in Admin → Integrations apply without a restart.
export const { handlers, auth, signOut } = NextAuth(async () => {
  await refreshConfig(db);
  return {
    session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
    pages: { signIn: "/login", error: "/login" },
    logger: {
      // A wrong password is normal and already audited. Other errors log the type only, never request data.
      // error.name is minified in production builds, so match on Auth.js's own type field.
      error(error) {
        const type = (error as { type?: string }).type ?? "UnknownError";
        if (type !== "CredentialsSignin") console.error(`[auth] ${type}`);
      },
      warn(code) {
        console.warn(`[auth] ${code}`);
      },
      debug() {},
    },
    providers: [
      Credentials({
        credentials: { email: {}, password: {}, totp: {} },
        async authorize(raw, request) {
          const parsed = credentialsSchema.safeParse({ ...raw, totp: raw.totp || undefined });
          if (!parsed.success) throw new LoginFailed("invalid");
          const ip = request.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ?? "unknown";
          try {
            const notified = { created: 0 };
            // An attack noticed here reaches phones at once, not at the next request.
            pushAfterResponse(() => notified.created > 0);
            return await countingNotifications(notified, () => authenticateCredentials(db, { ...parsed.data, ip }));
          } catch (error) {
            if (error instanceof LoginError) throw new LoginFailed(error.code);
            if (error instanceof AppError && error.code === "not_configured") {
              console.error(`Sign-in failed: ${error.message}`);
              throw new LoginFailed("not_configured");
            }
            throw error;
          }
        },
      }),
      ...(googleConfigured() ? [Google({ clientId: configValue("GOOGLE_CLIENT_ID"), clientSecret: configValue("GOOGLE_CLIENT_SECRET") })] : []),
    ],
    events: {
      async signOut(message) {
        const token = "token" in message ? message.token : null;
        if (!token?.sid) return;
        await removeSessionDevices(db, token.uid as string, token.sid as string);
        await endSession(db, token.sid as string);
      },
    },
    callbacks: {
      async signIn({ user, account, profile }) {
        if (account?.provider !== "google") return true;
        const allowed = await authorizeGoogleSignIn(db, {
          email: profile?.email ?? "", emailVerified: profile?.email_verified === true, name: profile?.name,
        });
        if (!allowed) return "/login?error=NotInvited";
        user.id = allowed.id;
        user.sessionVersion = allowed.sessionVersion;
        return true;
      },
      async jwt({ token, user }) {
        if (user) {
          token.uid = user.id;
          token.sv = user.sessionVersion ?? 0;
          token.sid = await startSession(db, user.id!);
        }
        return token;
      },
      async session({ session, token }) {
        session.user.id = token.uid as string;
        session.sessionVersion = token.sv as number;
        session.sid = token.sid as string | undefined;
        return session;
      },
    },
  };
});
