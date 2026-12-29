"use client";

import { useState } from "react";
import { api } from "@/lib/client/api";
import type { AddressAs } from "./types";

export const ADDRESS_OPTIONS: { value: AddressAs; label: string }[] = [{ value: "SIR", label: "Sir" }, { value: "MISS", label: "Miss" }, { value: "NAME", label: "My name" }];

/** Asked once. Sekani never works it out from a name. */
export function AddressChoice({ onSaved }: { onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function choose(addressAs: AddressAs) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/me/preferences", { method: "PUT", body: { addressAs } });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset className="rounded-2xl bg-(--hud-panel) p-3.5" data-testid="sekani-address">
      <legend className="sr-only">How should I address you?</legend>
      <p aria-hidden className="mb-2.5 text-sm font-medium">How should I address you?</p>
      <div className="flex flex-wrap gap-2">
        {ADDRESS_OPTIONS.map((option) => <button key={option.value} type="button" disabled={busy} onClick={() => void choose(option.value)} className="rounded-full border border-(--hud-line) px-3.5 py-1.5 text-sm hover:bg-(--hud-line)/60 focus-visible:ring-2 focus-visible:ring-(--hud-glow) focus-visible:outline-none disabled:opacity-45">{option.label}</button>)}
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-(--hud-behind)">{error}</p>}
    </fieldset>
  );
}
