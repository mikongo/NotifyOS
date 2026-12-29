"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { ADDRESS_OPTIONS } from "@/components/sekani/address-choice";
import type { AddressAs } from "@/components/sekani/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";

export function AddressPreference({ value }: { value: AddressAs | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function change(addressAs: AddressAs) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/me/preferences", { method: "PUT", body: { addressAs } });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle>How Sekani addresses you</CardTitle>
        <CardDescription>Until you choose, Sekani uses your first name.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <fieldset className="flex flex-wrap gap-5" disabled={busy}>
          <legend className="sr-only">How Sekani addresses you</legend>
          {ADDRESS_OPTIONS.map((option) => (
            <label key={option.value} className="flex items-center gap-2 text-sm">
              <input type="radio" name="addressAs" className="size-4 accent-primary" checked={value === option.value} onChange={() => void change(option.value)} /> {option.label}
            </label>
          ))}
        </fieldset>
        {error && <Alert>{error}</Alert>}
      </CardContent>
    </Card>
  );
}
