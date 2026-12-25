import { redirect } from "next/navigation";
import { googleConfigured } from "@/auth";
import { AuthShell } from "@/components/auth/auth-shell";
import { getCurrentUser } from "@/lib/server/session";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; setup?: string }> }) {
  if (await getCurrentUser()) redirect("/");
  const { error, setup } = await searchParams;
  const googleEnabled = googleConfigured();
  // Which settings are missing is for whoever runs the server, never for the sign-in page.
  if (!googleEnabled) console.info("[auth] Google sign-in is hidden: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to show it.");
  return (
    <AuthShell title="Welcome back">
      <LoginForm googleEnabled={googleEnabled} initialError={error} justSetUp={setup === "1"} />
    </AuthShell>
  );
}
