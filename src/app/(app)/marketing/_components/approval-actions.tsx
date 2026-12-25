"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

/** Uses the existing decide endpoint, which records the decision in the audit log. */
export function ApprovalActions({ id, canRequestChanges }: { id: string; canRequestChanges: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState<"reject" | "changes" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(body: { approved: boolean; note?: string }) {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ executionError?: string } | undefined>(`/api/v1/approvals/${id}/decide`, { method: "POST", body });
      if (result?.executionError) throw new Error(`Approved, but it could not be carried out: ${result.executionError}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note"));
    // Recorded as a rejection; the prefix tells the two apart.
    return decide({ approved: false, note: asking === "changes" ? `Changes requested: ${note}` : note });
  }

  return (
    <div className="space-y-2">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy || !canRequestChanges} title={canRequestChanges ? undefined : "Only posts can be sent back for changes"} onClick={() => setAsking(asking === "changes" ? null : "changes")} aria-expanded={asking === "changes"}>Request changes</Button>
        <Button variant="outline" disabled={busy} onClick={() => setAsking(asking === "reject" ? null : "reject")} aria-expanded={asking === "reject"}>Reject</Button>
        <Button disabled={busy} onClick={() => decide({ approved: true })}>Approve</Button>
      </div>
      {asking && <form key={asking} onSubmit={reject} className="flex items-end gap-2"><Field label={asking === "changes" ? "What should change" : "Reason"} name="note" required /><Button type="submit" disabled={busy}>{asking === "changes" ? "Send back" : "Confirm rejection"}</Button></form>}
    </div>
  );
}
