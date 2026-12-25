"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Field } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

type Status = { on: boolean; createdAt: string | null; lastUsedAt: string | null; suspended: boolean; folderUrl: string | null };

const BASE = "/api/v1/integrations/marketing-agents";

export function MarketingAgentsCard({ status }: { status: Status }) {
  const router = useRouter();
  // Held only while this page is open: it cannot be fetched again.
  const [key, setKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [confirming, setConfirming] = useState<"replace" | "off" | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    setConfirming(null);
    try {
      await action();
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Something went wrong" });
    } finally {
      setBusy(false);
    }
  }

  const make = () => run(async () => setKey((await api<{ key: string }>(BASE, { method: "POST" })).key));
  const turnOff = () => run(async () => {
    await api(BASE, { method: "DELETE" });
    setKey(null);
  });
  const test = () => run(async () => {
    const result = await api<{ ok: boolean; message: string }>(`${BASE}/test`, { method: "POST" });
    setMessage({ tone: result.ok ? "info" : "error", text: result.message });
  });
  function saveFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const folderUrl = String(new FormData(event.currentTarget).get("folderUrl"));
    return run(async () => {
      await api(BASE, { method: "PUT", body: { folderUrl } });
      setMessage({ tone: "info", text: "Folder link saved." });
    });
  }

  return (
    <Card data-testid="integration-marketing-agents">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Marketing agents</CardTitle>
          {status.on && !status.suspended ? <Badge>On</Badge> : <Badge variant="outline">{status.suspended ? "Suspended" : "Off"}</Badge>}
        </div>
        <CardDescription>A key that lets the marketing team&apos;s agents read campaigns and save their work</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {status.on && (
          <ul className="space-y-1 text-xs">
            <li className="flex justify-between gap-3"><span className="text-muted-foreground">Made</span><span>{formatDate(status.createdAt)}</span></li>
            <li className="flex justify-between gap-3"><span className="text-muted-foreground">Last used</span><span>{status.lastUsedAt ? formatDate(status.lastUsedAt) : "Never"}</span></li>
          </ul>
        )}
        {key && (
          <div className="space-y-2 rounded-lg border bg-muted p-3">
            <p className="font-medium">Copy this key now. It is not shown again.</p>
            <code data-testid="marketing-key" className="block text-xs break-all">{key}</code>
            <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(key)}>Copy</Button>
          </div>
        )}
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        {confirming ? (
          <div className="space-y-2">
            <p>{confirming === "replace" ? "The current key stops working at once." : "The agents lose access at once."}</p>
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={confirming === "replace" ? make : turnOff}>{confirming === "replace" ? "Replace it" : "Turn it off"}</Button>
              <Button size="sm" variant="outline" onClick={() => setConfirming(null)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {status.on ? <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming("replace")}>Replace key</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming("off")}>Turn off</Button>
            </> : <Button size="sm" disabled={busy} onClick={make}>Generate key</Button>}
            <Button size="sm" variant="outline" disabled={busy} onClick={test}>Test</Button>
          </div>
        )}
        <form onSubmit={saveFolder} className="flex items-end gap-2 border-t pt-3">
          <div className="min-w-0 flex-1"><Field label="Shared folder for large files (https link)" name="folderUrl" type="url" defaultValue={status.folderUrl ?? ""} /></div>
          <Button type="submit" size="sm" variant="outline" disabled={busy}>Save</Button>
        </form>
      </CardContent>
    </Card>
  );
}
