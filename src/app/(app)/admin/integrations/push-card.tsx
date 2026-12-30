"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";

const PATH = "/api/v1/integrations/push";

export function PushCard({ status, ready }: { status: { on: boolean; onServer: boolean; devices: number }; ready: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"replace" | "off" | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    setConfirming(null);
    try {
      await api(PATH, { method });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-testid="integration-push">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Phone notifications</CardTitle>
          <Badge variant={status.on ? "default" : "outline"}>{status.on ? "On" : "Off"}</Badge>
        </div>
        <CardDescription>Sends notifications to people&apos;s phones and computers while Notify OS is closed. No outside account is needed.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!ready ? <p>Waiting for the database update. It can be turned on once that has run.</p> : <>
          <p>{status.on ? `${status.devices} ${status.devices === 1 ? "device is" : "devices are"} on. Each person turns theirs on from their Account page.` : "Press once to make the key this needs. It is stored encrypted and never shown."}</p>
          {error && <Alert>{error}</Alert>}
          {confirming ? (
            <div className="space-y-2">
              <p>Every device stops getting notifications, and each person has to turn theirs on again.</p>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => send(confirming === "replace" ? "POST" : "DELETE")}>{confirming === "replace" ? "Replace it" : "Turn it off"}</Button>
                <Button size="sm" variant="outline" onClick={() => setConfirming(null)}>Cancel</Button>
              </div>
            </div>
          ) : status.onServer ? <p className="text-xs text-muted-foreground">The key is set on the server, so it is changed there.</p>
            : status.on ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming("replace")}>Replace key</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming("off")}>Turn off</Button>
              </div>
            ) : <Button size="sm" disabled={busy} onClick={() => send("POST")}>Turn on</Button>}
        </>}
      </CardContent>
    </Card>
  );
}
