"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

export function InstagramConnect({ connected, ready }: { connected: boolean; ready: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !ready} onClick={() => run(async () => { window.location.assign((await api<{ url: string }>("/api/v1/social/instagram")).url); })}>{connected ? "Connect again" : "Connect account"}</Button>
        {connected && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { await api("/api/v1/social/instagram", { method: "DELETE" }); router.refresh(); })}>Disconnect</Button>}
      </div>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
