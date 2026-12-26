"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Alert } from "@/components/forms";
import { FormFields } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError, fieldErrors } from "@/lib/client/api";
import { holdIdle } from "@/lib/client/busy";

type Role = { id: string; name: string };
const ACCEPT = ".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg";

async function send(url: string, form: FormData) {
  const release = holdIdle();
  const response = await fetch(url, { method: "POST", body: form }).finally(release);
  if (response.ok) return response.json();
  const json = await response.json().catch(() => null);
  throw new ApiError(json?.error?.code ?? "error", json?.error?.message ?? "The upload failed", json?.error?.details);
}

/** A new document, or with documentId a new version of one. */
export function UploadDocument({ documentId, employeeId, roles = [], label }: { documentId?: string; employeeId?: string; roles?: Role[]; label?: string }) {
  const router = useRouter();
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const newDocument = !documentId;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setDetails([]);
    try {
      const form = new FormData(event.currentTarget);
      if (employeeId) form.set("employeeId", employeeId);
      await send(documentId ? `/api/v1/documents/${documentId}/versions` : "/api/v1/documents", form);
      setOpen(false);
      setRestricted(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The upload failed");
      setDetails(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant={documentId || employeeId ? "outline" : "default"}>{label ?? (documentId ? "Upload new version" : "Upload document")}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{label ?? (documentId ? "Upload new version" : "Upload document")}</DialogTitle>
          <DialogDescription>
            PDF, Word, Excel, PowerPoint, text, CSV, PNG or JPEG, up to 10 MB. PDF, Word and text files are made searchable.
            {documentId && " A new version withdraws any AI approval."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          {error && <Alert>{error}</Alert>}
          {details.length > 0 && <ul className="list-disc pl-5 text-sm text-destructive">{details.map((line) => <li key={line}>{line}</li>)}</ul>}
          <div className="space-y-1.5">
            <Label htmlFor={`${prefix}-file`}>File</Label>
            <Input id={`${prefix}-file`} name="file" type="file" accept={ACCEPT} required />
          </div>
          {newDocument && (
            <FormFields fields={[
              { name: "title", label: "Title", hint: "Blank uses the file name." },
              { name: "category", label: "Category", placeholder: "Policy, contract, proposal" },
              { name: "description", label: "Description", type: "textarea" },
            ]} />
          )}
          {newDocument && !employeeId && (
            <fieldset className="space-y-2 text-sm">
              <legend className="mb-1 font-medium">Who can open it?</legend>
              <label className="flex items-center gap-2"><input type="radio" name="visibility" value="INTERNAL" checked={!restricted} onChange={() => setRestricted(false)} /> Everyone with document access</label>
              <label className="flex items-center gap-2"><input type="radio" name="visibility" value="ROLES" checked={restricted} onChange={() => setRestricted(true)} /> Only chosen roles</label>
              {restricted && (
                <div className="grid gap-1.5 pl-6 sm:grid-cols-2">
                  {roles.map((role) => <label key={role.id} className="flex items-center gap-2 text-xs"><input type="checkbox" name="roleIds" value={role.id} /> {role.name}</label>)}
                </div>
              )}
            </fieldset>
          )}
          <DialogFooter><Button type="submit" disabled={busy}>{busy ? "Uploading..." : "Upload"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Editable = { id: string; title: string; category: string | null; description: string | null; isHr: boolean; visibility: "INTERNAL" | "ROLES"; roleIds: string[] };

/** Renames a document and changes who can open it. The server checks that the person may. */
export function EditDocument({ document, roles }: { document: Editable; roles: Role[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [restricted, setRestricted] = useState(document.visibility === "ROLES");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const roleIds = form.getAll("roleIds").map(String);
    try {
      // HR documents are opened by HR access alone, so there is no choice to send for them.
      const access = document.isHr ? {} : restricted ? { visibility: "ROLES", roleIds } : { visibility: "INTERNAL" };
      await api(`/api/v1/documents/${document.id}`, { method: "PATCH", body: { title: form.get("title"), category: form.get("category"), description: form.get("description"), ...access } });
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That could not be saved");
    } finally {
      setBusy(false);
    }
  }

  function change(next: boolean) {
    // Opening again starts from what is saved, not from an abandoned choice.
    if (next) {
      setRestricted(document.visibility === "ROLES");
      setError(null);
    }
    setOpen(next);
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Rename and access</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Rename and access</DialogTitle>
          <DialogDescription>Downloads use this name too.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          {error && <Alert>{error}</Alert>}
          <FormFields fields={[
            { name: "title", label: "Name", required: true, defaultValue: document.title },
            { name: "category", label: "Category", defaultValue: document.category },
            { name: "description", label: "Description", type: "textarea", defaultValue: document.description },
          ]} />
          {!document.isHr && (
            <fieldset className="space-y-2 text-sm">
              <legend className="mb-1 font-medium">Who can open it?</legend>
              <label className="flex items-center gap-2"><input type="radio" name="visibility" checked={!restricted} onChange={() => setRestricted(false)} /> Everyone with document access</label>
              <label className="flex items-center gap-2"><input type="radio" name="visibility" checked={restricted} onChange={() => setRestricted(true)} /> Only chosen roles (and its owner)</label>
              {restricted && (
                <div className="grid gap-1.5 pl-6 sm:grid-cols-2">
                  {roles.map((role) => <label key={role.id} className="flex items-center gap-2 text-xs"><input type="checkbox" name="roleIds" value={role.id} defaultChecked={document.roleIds.includes(role.id)} /> {role.name}</label>)}
                </div>
              )}
            </fieldset>
          )}
          <DialogFooter><Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
