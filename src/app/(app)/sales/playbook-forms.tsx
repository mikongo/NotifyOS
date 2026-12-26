"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { FormDialog, type FieldDef } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/client/api";
import { holdIdle } from "@/lib/client/busy";
import { STAGE_KIND_LABELS } from "./stage-kinds";

type Option = { value: string; label: string };

/** A one-click change that reports why it was refused. */
function ActionButton({ label, ariaLabel, url, method, body }: { label: string; ariaLabel?: string; url: string; method: string; body?: unknown }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      await api(url, { method, body });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button variant="outline" size="sm" disabled={busy} aria-label={ariaLabel} onClick={run}>{label}</Button>
      {error && <Alert>{error}</Alert>}
    </span>
  );
}

// ---- A deal's checklist ----------------------------------------------------------------------------------------

export function StartPlaybook({ opportunityId, playbooks }: { opportunityId: string; playbooks: Option[] }) {
  return (
    <FormDialog
      trigger="Start checklist"
      title="Start the client life cycle"
      description="The deal gets its own copy of the playbook, so later edits to the playbook do not change it."
      submitLabel="Start"
      fields={[{ name: "playbookId", label: "Playbook", type: "select", required: true, options: playbooks }]}
      onSubmit={(values) => api(`/api/v1/opportunities/${opportunityId}/playbook`, { method: "POST", body: values })}
    />
  );
}

export function RemoveChecklist({ opportunityId }: { opportunityId: string }) {
  return <ActionButton label="Remove checklist" url={`/api/v1/opportunities/${opportunityId}/playbook`} method="DELETE" />;
}

export function CompleteStage({ id, name, companyCheck, searchFee }: { id: string; name: string; companyCheck: boolean; searchFee: string | null }) {
  const check: FieldDef[] = companyCheck ? [
    { name: "reference", label: "Company registration number", required: true },
    ...(searchFee ? [{ name: "feeReference", label: `Payment reference for the KES ${searchFee} search fee`, required: true }] : []),
    { name: "directorsMatch", label: "Do the CR12 directors match the IDs?", type: "select", required: true, defaultValue: "no", options: [{ value: "no", label: "Not confirmed" }, { value: "yes", label: "Yes, they match" }] },
  ] : [];
  return (
    <FormDialog
      trigger="Complete"
      title={`Complete: ${name}`}
      submitLabel="Mark complete"
      fields={[...check, { name: "note", label: "Note", type: "textarea" }]}
      onSubmit={({ directorsMatch, ...values }) => api(`/api/v1/deal-stages/${id}`, { method: "PATCH", body: { ...values, done: true, directorsMatch: directorsMatch === "yes" } })}
    />
  );
}

export function ReopenStage({ id, name }: { id: string; name: string }) {
  return <ActionButton label="Reopen" ariaLabel={`Reopen: ${name}`} url={`/api/v1/deal-stages/${id}`} method="PATCH" body={{ done: false }} />;
}

export function AttachFile({ id, name, identity }: { id: string; name: string; identity: boolean }) {
  return (
    <FormDialog
      trigger="Attach file"
      triggerVariant="outline"
      title={`Attach a file: ${name}`}
      description={identity ? "Saved as confidential: only Super Admins, directors and you can open it, and AI can never read it." : "Saved in Documents. PDF, Word, Excel, PowerPoint, text, CSV, PNG or JPEG, up to 10 MB."}
      submitLabel="Attach"
      fields={[{ name: "title", label: "Title", hint: "Blank uses the client, stage and file name." }]}
      onSubmit={async (values) => {
        const form = new FormData();
        form.set("file", values.file as unknown as File);
        if (values.title) form.set("title", values.title);
        const release = holdIdle();
        const response = await fetch(`/api/v1/deal-stages/${id}/files`, { method: "POST", body: form }).finally(release);
        if (response.ok) return;
        const json = await response.json().catch(() => null);
        throw new ApiError(json?.error?.code ?? "error", json?.error?.message ?? "The upload failed", json?.error?.details);
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`file-${id}`}>File</Label>
        <Input id={`file-${id}`} name="file" type="file" accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg" required />
      </div>
    </FormDialog>
  );
}

// ---- Playbooks -----------------------------------------------------------------------------------------------

type Playbook = { id: string; name: string; description: string | null; depositPercent: number; companyCheckAbove: string | null; searchFee: string | null; active: boolean };
type Stage = { id: string; name: string; kind: string; fromClient: string[]; weSend: string[]; doneWhen: string; needsFile: boolean };

export function PlaybookDialog({ playbook }: { playbook?: Playbook }) {
  return (
    <FormDialog
      trigger={playbook ? "Edit settings" : "New playbook"}
      triggerVariant={playbook ? "outline" : "default"}
      title={playbook ? `Edit ${playbook.name}` : "New playbook"}
      description="Deals already under way keep the settings they started with."
      fields={[
        { name: "name", label: "Name", required: true, defaultValue: playbook?.name },
        { name: "description", label: "Description", defaultValue: playbook?.description },
        { name: "depositPercent", label: "Deposit before work, %", type: "number", required: true, min: "0", max: "100", step: "1", defaultValue: playbook?.depositPercent ?? 100 },
        { name: "companyCheckAbove", label: "Company check above, KES before tax", type: "number", min: "0", step: "0.01", defaultValue: playbook?.companyCheckAbove, hint: "Blank means no company check." },
        { name: "searchFee", label: "Search fee paid by the client, KES", type: "number", min: "0", step: "0.01", defaultValue: playbook?.searchFee },
        ...(playbook ? [{ name: "active", label: "Available for new deals", type: "select" as const, required: true, defaultValue: String(playbook.active), options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] }] : []),
      ]}
      onSubmit={({ active, ...values }) => api(playbook ? `/api/v1/playbooks/${playbook.id}` : "/api/v1/playbooks", { method: playbook ? "PATCH" : "POST", body: { ...values, ...(active ? { active: active === "true" } : {}) } })}
    />
  );
}

const asLines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export function StageDialog({ playbookId, stage }: { playbookId: string; stage?: Stage }) {
  return (
    <FormDialog
      trigger={stage ? "Edit" : "Add stage"}
      triggerVariant="outline"
      title={stage ? `Edit ${stage.name}` : "Add stage"}
      fields={[
        { name: "name", label: "Stage name", required: true, defaultValue: stage?.name },
        { name: "fromClient", label: "From the client, one per line", type: "textarea", defaultValue: stage?.fromClient.join("\n") },
        { name: "weSend", label: "We send, one per line", type: "textarea", defaultValue: stage?.weSend.join("\n") },
        { name: "doneWhen", label: "Move on when", required: true, defaultValue: stage?.doneWhen },
        { name: "kind", label: "Rule", type: "select", required: true, defaultValue: stage?.kind ?? "STANDARD", options: Object.entries(STAGE_KIND_LABELS).map(([value, label]) => ({ value, label })) },
        { name: "needsFile", label: "Needs a file before completing", type: "select", required: true, defaultValue: String(stage?.needsFile ?? false), options: [{ value: "false", label: "No" }, { value: "true", label: "Yes" }] },
      ]}
      onSubmit={({ fromClient, weSend, needsFile, ...values }) => api(stage ? `/api/v1/playbook-stages/${stage.id}` : `/api/v1/playbooks/${playbookId}/stages`, {
        method: stage ? "PATCH" : "POST",
        body: { ...values, fromClient: asLines(fromClient), weSend: asLines(weSend), needsFile: needsFile === "true" },
      })}
    />
  );
}

export function StageOrder({ id, name, first, last }: { id: string; name: string; first: boolean; last: boolean }) {
  const url = `/api/v1/playbook-stages/${id}`;
  return (
    <span className="flex flex-wrap items-start gap-1.5">
      {!first && <ActionButton label="Up" ariaLabel={`Move up: ${name}`} url={url} method="PATCH" body={{ move: "up" }} />}
      {!last && <ActionButton label="Down" ariaLabel={`Move down: ${name}`} url={url} method="PATCH" body={{ move: "down" }} />}
      <ActionButton label="Remove" ariaLabel={`Remove: ${name}`} url={url} method="DELETE" />
    </span>
  );
}
