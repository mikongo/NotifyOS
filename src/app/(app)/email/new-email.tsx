"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

/** Makes the draft, or opens the reply that is already there, and goes to it. */
export function NewEmail({ inReplyToId, label = "Write an email" }: { inReplyToId?: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <Button size="sm" disabled={busy} onClick={async () => {
        setBusy(true);
        setError(null);
        try {
          const draft = await api<{ id: string }>("/api/v1/email-drafts", { method: "POST", body: { inReplyToId } });
          router.push(`/email/drafts/${draft.id}`);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Something went wrong");
          setBusy(false);
        }
      }}>{label}</Button>
      {error && <span role="alert" className="max-w-sm text-xs text-destructive">{error}</span>}
    </span>
  );
}
