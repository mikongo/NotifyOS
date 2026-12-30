"use client";

import { useEffect, useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { AuthButton, AuthField } from "@/components/auth/auth-fields";
import { Alert } from "@/components/forms";

const MESSAGES: Record<string, string> = {
  invalid: "Email or password is wrong.",
  mfa_invalid: "That authenticator code is not correct.",
  rate_limited: "Too many attempts. Wait 15 minutes and try again.",
  not_configured: "Sign-in is unavailable. Contact an administrator.",
  NotInvited: "This Google account has not been invited to Notify OS.",
  AccessDenied: "This account has not been invited to Notify OS.",
};

export function LoginForm({ googleEnabled, initialError, justSetUp, returnTo }: { googleEnabled: boolean; initialError?: string; justSetUp: boolean; returnTo: string }) {
  const [error, setError] = useState(initialError ? MESSAGES[initialError] ?? "Sign-in failed. Try again." : null);
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  // Before hydration the browser would submit this form itself, so the button waits for React.
  useEffect(() => setReady(true), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const result = await signIn("credentials", {
      email: form.get("email"), password: form.get("password"), totp: form.get("totp") ?? "", redirect: false,
    });
    if (result?.ok && !result.error) {
      // Plays the welcome intro once, on the first page after signing in.
      sessionStorage.setItem("sekani-welcome", "pending");
      window.location.assign(returnTo);
      return;
    }
    setBusy(false);
    if (result?.code === "mfa_required") setNeedsCode(true);
    else setError(MESSAGES[result?.code ?? ""] ?? "Sign-in failed. Try again.");
  }

  return (
    <div className="space-y-3">
      {justSetUp && <Alert tone="info">Your password is set. You can sign in now.</Alert>}
      {/* POST, so that even a native submit could never put a password in the URL or server logs. */}
      <form method="post" onSubmit={submit} className="space-y-3">
        <AuthField label="Email" name="email" type="email" autoComplete="email" required />
        <AuthField label="Password" name="password" type="password" autoComplete="current-password" required />
        {needsCode && <AuthField label="Authenticator code" name="totp" inputMode="numeric" autoComplete="one-time-code" autoFocus required />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AuthButton type="submit" className="mt-2" disabled={busy || !ready}>{busy ? "Signing in…" : "Sign in"}</AuthButton>
      </form>
      {googleEnabled && (
        <AuthButton variant="plain" onClick={() => { sessionStorage.setItem("sekani-welcome", "pending"); void signIn("google", { redirectTo: returnTo }); }}>
          Continue with Google
        </AuthButton>
      )}
      {error && <p className="text-center text-xs text-muted-foreground">Access is by invitation only.</p>}
    </div>
  );
}
