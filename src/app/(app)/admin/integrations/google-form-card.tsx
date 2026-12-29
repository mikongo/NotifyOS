"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

type Status = { on: boolean; onServer: boolean; received: number; lastReceivedAt: string | null };

const PATH = "/api/v1/integrations/google-form";

export function GoogleFormCard({ status, address }: { status: Status; address: string }) {
  const router = useRouter();
  // Held only while this page is open: it cannot be fetched again.
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"replace" | "off" | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setConfirming(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  const make = () => run(async () => setKey((await api<{ key: string }>(PATH, { method: "POST" })).key));
  const turnOff = () => run(async () => {
    await api(PATH, { method: "DELETE" });
    setKey(null);
  });

  return (
    <Card data-testid="integration-google-form">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Google Form</CardTitle>
          <Badge variant={status.on ? "default" : "outline"}>{status.on ? "On" : "Off"}</Badge>
        </div>
        <CardDescription>Sends each response to the AI Skills form into the CRM</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ul className="space-y-1 text-xs">
          <li className="flex justify-between gap-3"><span className="text-muted-foreground">Responses received</span><span>{status.received}</span></li>
          <li className="flex justify-between gap-3"><span className="text-muted-foreground">Last new response</span><span>{status.lastReceivedAt ? formatDate(status.lastReceivedAt) : "None yet"}</span></li>
          <li className="flex justify-between gap-3"><span className="text-muted-foreground">Address</span><span className="min-w-0 text-right break-all">{address}</span></li>
        </ul>
        {key && (
          <div className="space-y-2 rounded-lg border bg-muted p-3">
            <p className="font-medium">Copy this key now. It is not shown again.</p>
            <code data-testid="google-form-key" className="block text-xs break-all">{key}</code>
            <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(key)}>Copy</Button>
            <p className="text-xs text-muted-foreground">Paste it into the form&apos;s script as NOTIFY_OS_SECRET.</p>
          </div>
        )}
        {error && <Alert>{error}</Alert>}
        {confirming ? (
          <div className="space-y-2">
            <p>{confirming === "replace" ? "The current key stops working within 30 seconds. Responses wait in Google until the new key is in the form's script." : "Responses stop arriving within 30 seconds. They stay in Google and can be sent later."}</p>
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={confirming === "replace" ? make : turnOff}>{confirming === "replace" ? "Replace it" : "Turn it off"}</Button>
              <Button size="sm" variant="outline" onClick={() => setConfirming(null)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {status.on ? <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming("replace")}>Replace key</Button>
              {!status.onServer && <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming("off")}>Turn off</Button>}
            </> : <Button size="sm" disabled={busy} onClick={make}>Generate key</Button>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
