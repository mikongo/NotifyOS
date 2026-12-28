"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

export function FinishConnect({ code, state }: { code: string | null; state: string | null }) {
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function finish() {
    setBusy(true);
    try {
      const result = await api<{ username: string }>("/api/v1/social/instagram", { method: "POST", body: { code, state } });
      setMessage({ tone: "info", text: `Connected to @${result.username}.` });
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="max-w-lg space-y-3">
      <h1 className="text-2xl font-semibold">Connect Instagram</h1>
      {code && state ? <p className="text-sm">Instagram has confirmed the sign-in. Finish to let approved posts go to that account.</p> : <p className="text-sm">Instagram did not confirm the sign-in. Go back and press Connect again.</p>}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <div className="flex items-center gap-3">
        {code && state && message?.tone !== "info" && <Button disabled={busy} onClick={finish}>{busy ? "Connecting..." : "Finish connecting"}</Button>}
        <Link href="/admin/integrations" className="text-sm underline">Back to Integrations</Link>
      </div>
    </section>
  );
}
