"use client";

import { useState } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api } from "@/lib/client/api";
import { formatDate, titleCase } from "@/lib/format";

type Activity = { id: string; type: string; subject: string; body: string | null; createdAt: string; createdBy: { name: string | null; email: string } };

/** A lead's notes and history, such as the answers someone gave on the Google Form. Everything is shown as plain text. */
export function LeadDetails({ id, name, notes }: { id: string; name: string; notes: string | null }) {
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(open: boolean) {
    if (!open) return;
    setError(null);
    try {
      setActivities((await api<{ items: Activity[] }>(`/api/v1/activities?leadId=${id}`)).items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the history");
    }
  }

  return (
    <Dialog onOpenChange={load}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Details</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>Notes and history for this lead.</DialogDescription>
        </DialogHeader>
        <p className="text-sm break-words whitespace-pre-wrap">{notes || "No notes."}</p>
        {error && <Alert>{error}</Alert>}
        <ul className="divide-y border-t text-sm">
          {activities?.map((activity) => (
            <li key={activity.id} className="py-3">
              <span className="font-medium break-words">{titleCase(activity.type)}: {activity.subject}</span>
              {activity.body && <span className="mt-1 block break-words whitespace-pre-wrap">{activity.body}</span>}
              <span className="mt-1 block text-xs text-muted-foreground">{activity.createdBy.name ?? activity.createdBy.email} · {formatDate(activity.createdAt)}</span>
            </li>
          ))}
          {!error && activities?.length === 0 && <li className="py-3 text-muted-foreground">Nothing logged yet.</li>}
          {!error && !activities && <li className="py-3 text-muted-foreground">Loading...</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
