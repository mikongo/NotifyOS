import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { InviteForm } from "./invite-form";

export default function InvitePage() {
  return (
    <AuthShell title="Set your password">
      <InviteForm />
      {/* People often come back through the same link after setting up, so the way to sign in must be here too. */}
      <p className="mt-4 text-center text-sm text-muted-foreground">
        Already set your password? <Link href="/login" className="font-medium text-foreground underline underline-offset-4">Sign in</Link>
      </p>
    </AuthShell>
  );
}
