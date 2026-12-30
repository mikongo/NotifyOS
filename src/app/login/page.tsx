import { redirect } from "next/navigation";
import { googleConfigured } from "@/auth";
import { AuthShell } from "@/components/auth/auth-shell";
import { getCurrentUser } from "@/lib/server/session";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; setup?: string; next?: string }> }) {
  const { error, setup, next } = await searchParams;
  // Only a tapped notification asks to come back somewhere, so nothing else is accepted: a link cannot send people elsewhere.
  const returnTo = next && /^\/notifications\/[0-9a-f-]{36}$/.test(next) ? next : "/";
  if (await getCurrentUser()) redirect(returnTo);
  const googleEnabled = googleConfigured();
  // Which settings are missing is for whoever runs the server, never for the sign-in page.
  if (!googleEnabled) console.info("[auth] Google sign-in is hidden: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to show it.");
  return (
    <AuthShell title="Welcome back">
      <LoginForm googleEnabled={googleEnabled} initialError={error} justSetUp={setup === "1"} returnTo={returnTo} />
    </AuthShell>
  );
}
