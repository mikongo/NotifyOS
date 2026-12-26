"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

/** Uses the existing decide endpoint, which records the decision in the audit log. */
export function ApprovalActions({ id, canRequestChanges, contentId }: { id: string; canRequestChanges: boolean; contentId?: string }) {
  const router = useRouter();
  const [asking, setAsking] = useState<"reject" | "changes" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once changes are sent back, while the agent works and if it could not finish.
  const [revising, setRevising] = useState<string | null>(null);
  const [sentBack, setSentBack] = useState(false);

  async function revise() {
    setRevising("Sent back. The Content Creator is making the change. This can take a minute or two; stay on this page.");
    try {
      const result = await api<{ applicable: boolean; resubmitted?: boolean; reply?: string }>(`/api/v1/content/${contentId}/revise`, { method: "POST" });
      if (result.applicable && !result.resubmitted) return setRevising(`Sent back, but the agent did not send a new version: ${result.reply}`);
      router.refresh();
    } catch (err) {
      setRevising(`Sent back and kept as a draft. It could not be revised automatically: ${err instanceof Error ? err.message : "something went wrong"}`);
    }
  }

  async function decide(body: { approved: boolean; note?: string }, thenRevise = false) {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ executionError?: string } | undefined>(`/api/v1/approvals/${id}/decide`, { method: "POST", body });
      if (result?.executionError) throw new Error(`Approved, but it could not be carried out: ${result.executionError}`);
      if (thenRevise) {
        setSentBack(true);
        // Refreshing first would remove this card while the agent is still working.
        await revise();
      } else router.refresh();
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
    return decide({ approved: false, note: asking === "changes" ? `Changes requested: ${note}` : note }, asking === "changes" && !!contentId);
  }

  if (sentBack) return <p role="status" className="w-full text-sm">{revising}</p>;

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
