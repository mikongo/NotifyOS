"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client/api";

type Picture = "logo" | "own" | "none";

export function TemplateForm({ signOff, details, picture, hasOwn }: { signOff: string; details: string; picture: Picture; hasOwn: boolean }) {
  const router = useRouter();
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      setMessage({ tone: "info", text: done });
      router.refresh();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form key={picture} className="space-y-4 rounded-[18px] border bg-card p-5" onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = Object.fromEntries(new FormData(event.currentTarget));
      void run(() => api("/api/v1/emails/template", { method: "PUT", body: { signOff: form.signOff, details: form.details, picture: form.picture } }), "Saved. The preview shows the new look.");
    }}>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <div className="space-y-1.5"><Label htmlFor={`${id}-sign`}>Sign-off</Label><Input id={`${id}-sign`} name="signOff" required maxLength={100} defaultValue={signOff} /></div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-details`}>Company details</Label>
        <Textarea id={`${id}-details`} name="details" maxLength={600} defaultValue={details} className="min-h-28" />
        <p className="text-xs text-muted-foreground">The name of whoever approves the email goes above these.</p>
      </div>
      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1 font-medium">Picture at the bottom</legend>
        {([["logo", "The Notify Labs logo"], ["own", hasOwn ? "Your own picture" : "Your own picture (upload one first)"], ["none", "No picture"]] as const).map(([value, label]) => (
          <label key={value} className="flex items-center gap-2"><input type="radio" name="picture" value={value} defaultChecked={picture === value} disabled={value === "own" && !hasOwn} /> {label}</label>
        ))}
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => picker.current?.click()}>{hasOwn ? "Replace your picture" : "Upload your picture"}</Button>
        <input ref={picker} type="file" accept="image/png,image/jpeg" hidden aria-label="Choose the picture" onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const form = new FormData();
          form.set("file", file);
          void run(() => api("/api/v1/emails/template/picture", { method: "POST", form }), "Picture saved and in use.");
        }} />
        <p className="text-xs text-muted-foreground">PNG or JPEG, at most 400 KB. About 600 pixels wide looks best.</p>
      </fieldset>
      <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
    </form>
  );
}
