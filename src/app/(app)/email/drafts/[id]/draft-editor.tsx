"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Alert } from "@/components/forms";
import { Paperclip, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, fieldErrors } from "@/lib/client/api";
import { EmailFrame } from "../../email-frame";

type File = { kind: "document" | "invoice" | "quotation" | "proposal"; id: string; name: string };
type Draft = { id: string; version: number; to: string[]; cc: string[]; subject: string; body: string; attachments: File[]; byAgent: boolean };

const people = (text: string) => text.split(/[,;\s]+/).filter(Boolean);
const same = (a: File, b: File) => a.kind === b.kind && a.id === b.id;

export function DraftEditor({ draft, choices, maySend, ready, mayUpload }: { draft: Draft; choices: File[]; maySend: boolean; ready: boolean; mayUpload: boolean }) {
  const router = useRouter();
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [to, setTo] = useState(draft.to.join(", "));
  const [cc, setCc] = useState(draft.cc.join(", "));
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [files, setFiles] = useState(draft.attachments);
  const [find, setFind] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<{ html: string; version: number } | null>(null);
  const version = useRef(draft.version);
  const url = `/api/v1/email-drafts/${draft.id}`;

  async function run(what: string, work: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError([err instanceof Error ? err.message : "Something went wrong", ...fieldErrors(err)].join(". "));
    } finally {
      setBusy(null);
    }
  }
  const save = async () => {
    const saved = await api<{ version: number }>(url, { method: "PUT", body: { version: version.current, to: people(to), cc: people(cc), subject, body, attachments: files.map(({ kind, id }) => ({ kind, id })) } });
    version.current = saved.version;
    return saved.version;
  };
  // Saved first, so what is shown is exactly what would go.
  const look = () => run("look", async () => { const saved = await save(); setReview({ html: (await api<{ html: string }>(`${url}/preview`)).html, version: saved }); });
  const send = () => run("send", async () => {
    try {
      await api(`${url}/send`, { method: "POST", body: { version: review!.version } });
      router.push("/email/sent");
    } finally {
      setReview(null);
      router.refresh();
    }
  });
  const upload = (file: globalThis.File) => run("upload", async () => {
    const form = new FormData();
    form.set("file", file);
    form.set("category", "Email attachment");
    const made = await api<{ id: string; title: string }>("/api/v1/documents", { method: "POST", form });
    setFiles((list) => [...list, { kind: "document", id: made.id, name: made.title }]);
  });
  const shown = choices.filter((choice) => !files.some((file) => same(file, choice)) && choice.name.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 50);

  return (
    <div className="space-y-4 rounded-[18px] border bg-card p-5">
      {draft.byAgent && <p className="rounded-lg bg-muted px-4 py-2 text-sm">Drafted by the Inbox agent. Read it carefully and change anything you like.</p>}
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor={`${id}-to`}>To</Label><Input id={`${id}-to`} value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com" autoComplete="off" /></div>
        <div className="space-y-1.5"><Label htmlFor={`${id}-cc`}>Copy to (optional)</Label><Input id={`${id}-cc`} value={cc} onChange={(e) => setCc(e.target.value)} autoComplete="off" /></div>
      </div>
      <div className="space-y-1.5"><Label htmlFor={`${id}-subject`}>Subject</Label><Input id={`${id}-subject`} value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} /></div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-body`}>Message</Label>
        <Textarea id={`${id}-body`} value={body} maxLength={20000} onChange={(e) => setBody(e.target.value)} className="min-h-64" />
        <p className="text-xs text-muted-foreground">Your name, the company details and the picture are added at the bottom for you.</p>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Attached files</p>
        <ul className="flex flex-wrap gap-2 empty:hidden">
          {files.map((file) => (
            <li key={`${file.kind}-${file.id}`} className="inline-flex max-w-full items-center gap-1.5 rounded-full border py-1 pr-1 pl-3 text-sm">
              <Paperclip className="size-4 shrink-0" /><span className="truncate">{file.name}</span>
              <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((list) => list.filter((item) => !same(item, file)))} className="flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-muted"><X className="size-3.5" /></button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setChoosing(true)} disabled={files.length >= 10}>Attach from Notify OS</Button>
          {mayUpload && <Button variant="outline" size="sm" onClick={() => picker.current?.click()} disabled={busy !== null || files.length >= 10}>{busy === "upload" ? "Uploading..." : "Attach from this device"}</Button>}
          <input ref={picker} type="file" hidden aria-label="Choose a file to attach" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
        </div>
        {mayUpload && <p className="text-xs text-muted-foreground">A file from this device is also saved in Documents, where the team can see it. HR and confidential documents cannot be attached.</p>}
      </div>
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button onClick={look} disabled={busy !== null}>{busy === "look" ? "Opening..." : maySend ? "Check and approve" : "Save and look"}</Button>
        <Button variant="outline" disabled={busy !== null} onClick={() => run("save", async () => { await save(); router.refresh(); })}>{busy === "save" ? "Saving..." : "Save"}</Button>
        <Button variant="ghost" disabled={busy !== null} onClick={() => { if (window.confirm("Discard this email? It will not be sent.")) void run("discard", async () => { await api(url, { method: "DELETE" }); router.push("/email/drafts"); router.refresh(); }); }}>Discard</Button>
      </div>

      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Attach from Notify OS</DialogTitle><DialogDescription>Documents, issued invoices, quotations and proposals you can open.</DialogDescription></DialogHeader>
          <Input aria-label="Find a file" placeholder="Find a file" value={find} onChange={(e) => setFind(e.target.value)} />
          <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border empty:hidden">
            {shown.map((choice) => <li key={`${choice.kind}-${choice.id}`}><button type="button" className="w-full px-3 py-2 text-left text-sm break-words hover:bg-muted" onClick={() => { setFiles((list) => [...list, choice]); setChoosing(false); setFind(""); }}>{choice.name}</button></li>)}
          </ul>
          {shown.length === 0 && <p className="text-sm text-muted-foreground">Nothing found.</p>}
        </DialogContent>
      </Dialog>

      <Dialog open={review !== null} onOpenChange={(open) => { if (!open && busy !== "send") { setReview(null); router.refresh(); } }}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{maySend ? "Approve this email" : "How it looks"}</DialogTitle>
            <DialogDescription className="break-words">To {[...people(to), ...people(cc)].join(", ") || "nobody yet"}. Subject: {subject || "none yet"}.{files.length ? ` Attached: ${files.map((file) => file.name).join(", ")}.` : ""}</DialogDescription>
          </DialogHeader>
          {review && <EmailFrame html={review.html} />}
          <DialogFooter>
            <Button variant="outline" disabled={busy === "send"} onClick={() => { setReview(null); router.refresh(); }}>Go back and edit</Button>
            {maySend && <Button disabled={busy !== null || !ready} onClick={send}>{busy === "send" ? "Sending..." : "Approve and send"}</Button>}
          </DialogFooter>
          {maySend && !ready && <p className="text-sm text-muted-foreground">Email is not set up yet, so it cannot be sent.</p>}
          {!maySend && <p className="text-sm text-muted-foreground">It is saved. Someone who approves emails can send it.</p>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
