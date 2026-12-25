"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";
import { REQUEST_CHANGES_CONNECTED } from "../_data/connections";

/** Uses the existing decide endpoint, which records the decision in the audit log. */
export function ApprovalActions({ id }: { id: string }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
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
    return decide({ approved: false, note: String(new FormData(event.currentTarget).get("note")) });
  }

  return (
    <div className="space-y-2">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!REQUEST_CHANGES_CONNECTED} title="Request changes is not connected yet">Request changes</Button>
        <Button variant="outline" disabled={busy} onClick={() => setRejecting(!rejecting)} aria-expanded={rejecting}>Reject</Button>
        <Button disabled={busy} onClick={() => decide({ approved: true })}>Approve</Button>
      </div>
      {rejecting && <form onSubmit={reject} className="flex items-end gap-2"><Field label="Reason" name="note" required /><Button type="submit" disabled={busy}>Confirm rejection</Button></form>}
    </div>
  );
}
