"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client/api";

export function ProfileForm({ profile, evidence, canWrite }: { profile: string; evidence: string; canWrite: boolean }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage(null);
    try {
      await api("/api/v1/funding/profile", { method: "PUT", body: { profile: String(data.get("profile")), evidence: String(data.get("evidence")) } });
      setMessage({ ok: true, text: "Saved." });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4 rounded-[18px] border bg-card p-5">
      <div className="space-y-1.5">
        <Label htmlFor="profile">Company, products, goals and team</Label>
        <Textarea id="profile" name="profile" rows={12} defaultValue={profile} readOnly={!canWrite} maxLength={20000} placeholder="Legal name, country, stage, products, goals for the next 12 months, what each team member can speak on and wants, hours a week, and what we will not do." />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="evidence">Approved facts, with proof and the date checked</Label>
        <Textarea id="evidence" name="evidence" rows={10} defaultValue={evidence} readOnly={!canWrite} maxLength={20000} placeholder="User numbers, results, testimonials, awards, documents. One per line: fact, where the proof is, date." />
      </div>
      {canWrite && <Button type="submit" disabled={busy}>Save</Button>}
      {message && <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p>}
    </form>
  );
}
