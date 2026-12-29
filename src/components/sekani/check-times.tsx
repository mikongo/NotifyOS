"use client";

import { useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api } from "@/lib/client/api";
import type { Monitor } from "./types";

/** When Sekani checks on everyone. This is for the whole company, unlike Pause, which is only this screen. */
export function CheckTimes({ monitor, onSaved, className }: { monitor: Monitor; onSaved: () => Promise<void>; className?: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/sekani/monitor", { method: "PUT", body: { enabled: form.get("enabled") === "on", startOfDay: form.get("startOfDay"), dueSoon: form.get("dueSoon"), endOfDay: form.get("endOfDay") } });
      await onSaved();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><button type="button" className={className}>Check times</button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Scheduled checks</DialogTitle>
          <DialogDescription>For everyone, Monday to Friday, Nairobi time. Sekani messages only people with tasks that are due or overdue, and gives directors a summary of the team.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <label className="flex items-center gap-3 text-sm"><input type="checkbox" name="enabled" defaultChecked={monitor.enabled} className="size-5 accent-primary" /> Run the checks</label>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Start of day" name="startOfDay" type="time" defaultValue={monitor.startOfDay} required />
            <Field label="Tasks almost due" name="dueSoon" type="time" defaultValue={monitor.dueSoon} required />
            <Field label="End of day" name="endOfDay" type="time" defaultValue={monitor.endOfDay} required />
          </div>
          {error && <Alert>{error}</Alert>}
          <DialogFooter><Button type="submit" disabled={busy}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
