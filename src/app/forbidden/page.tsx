import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";

export default function ForbiddenPage() {
  return (
    <AuthShell title="No access">
      <p className="text-sm text-muted-foreground">Your role does not include this page. Ask an administrator if you need it.</p>
      <Link href="/" className="mt-4 inline-block text-sm font-medium underline">Go to your start page</Link>
    </AuthShell>
  );
}
