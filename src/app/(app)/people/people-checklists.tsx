"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/forms";
import { FormDialog, type FieldDef } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client/api";

type Option = { value: string; label: string };
type Kind = "ONBOARDING" | "OFFBOARDING";

/** A one-click change that reports why it was refused. */
function ActionButton({ label, ariaLabel, url, method, body }: { label: string; ariaLabel?: string; url: string; method: string; body?: unknown }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      await api(url, { method, body });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant="outline" size="sm" disabled={busy} aria-label={ariaLabel} onClick={run}>{label}</Button>
      {error && <Alert>{error}</Alert>}
    </span>
  );
}

export function ItemActions({ id, title, done }: { id: string; title: string; done: boolean }) {
  const url = `/api/v1/checklist-items/${id}`;
  return (
    <span className="flex items-start gap-1.5">
      <ActionButton label={done ? "Reopen" : "Done"} ariaLabel={`${done ? "Reopen" : "Done"}: ${title}`} url={url} method="PATCH" body={{ done: !done }} />
      {!done && <ActionButton label="Remove" ariaLabel={`Remove: ${title}`} url={url} method="DELETE" />}
    </span>
  );
}

export function StartChecklist({ employeeId, kind, lastDay }: { employeeId: string; kind: Kind; lastDay?: string }) {
  const leaving = kind === "OFFBOARDING";
  return (
    <FormDialog
      trigger={leaving ? "Start offboarding" : "Start onboarding"}
      triggerVariant="outline"
      title={leaving ? "Start offboarding" : "Start onboarding"}
      description={leaving ? "Due dates count from the last working day, which is saved as the end date." : "Due dates count from the employee's start date."}
      submitLabel="Create checklist"
      fields={leaving ? [{ name: "lastDay", label: "Last working day", type: "date", required: true, defaultValue: lastDay }] : []}
      onSubmit={(values) => api(`/api/v1/employees/${employeeId}/checklists`, { method: "POST", body: { ...values, kind } })}
    />
  );
}

export function AddItem({ employeeId, kind }: { employeeId: string; kind: Kind }) {
  return (
    <FormDialog
      trigger="Add item"
      triggerVariant="outline"
      title="Add checklist item"
      submitLabel="Add"
      fields={[
        { name: "title", label: "What needs doing", required: true },
        { name: "owner", label: "Who does it", type: "select", required: true, options: ["HR", "IT", "Manager"].map((value) => ({ value, label: value })) },
        { name: "dueDate", label: "Due", type: "date" },
      ]}
      onSubmit={(values) => api(`/api/v1/employees/${employeeId}/checklists/items`, { method: "POST", body: { ...values, kind } })}
    />
  );
}

const assetFields = (asset?: { tag: string; name: string; category: string | null; serialNumber: string | null; notes: string | null }): FieldDef[] => [
  { name: "tag", label: "Asset tag", required: true, placeholder: "NT-LAP-001", defaultValue: asset?.tag },
  { name: "name", label: "Name", required: true, placeholder: "Dell Latitude laptop", defaultValue: asset?.name },
  { name: "category", label: "Category", placeholder: "Laptop, phone, access card", defaultValue: asset?.category },
  { name: "serialNumber", label: "Serial number", defaultValue: asset?.serialNumber },
  { name: "notes", label: "Notes", defaultValue: asset?.notes },
];

export function NewAsset() {
  return <FormDialog trigger="New asset" title="New asset" submitLabel="Add asset" fields={assetFields()} onSubmit={(values) => api("/api/v1/assets", { method: "POST", body: values })} />;
}

export function AssetActions({ asset, employees }: { asset: { id: string; tag: string; name: string; category: string | null; serialNumber: string | null; notes: string | null; status: string }; employees: Option[] }) {
  const url = `/api/v1/assets/${asset.id}`;
  return (
    <div className="flex flex-wrap items-start justify-end gap-1.5">
      {asset.status === "AVAILABLE" && (
        <FormDialog
          trigger="Issue"
          triggerVariant="outline"
          title={`Issue ${asset.tag}`}
          submitLabel="Issue"
          fields={[{ name: "employeeId", label: "Employee", type: "select", required: true, options: employees }, { name: "note", label: "Note", placeholder: "Condition, charger included" }]}
          onSubmit={(values) => api(`${url}/issue`, { method: "POST", body: values })}
        />
      )}
      {asset.status === "ISSUED" && <ReturnAsset id={asset.id} tag={asset.tag} />}
      <FormDialog trigger="Edit" triggerVariant="outline" title={`Edit ${asset.tag}`} fields={assetFields(asset)} onSubmit={(values) => api(url, { method: "PATCH", body: values })} />
      {asset.status !== "ISSUED" && <ActionButton label={asset.status === "RETIRED" ? "Restore" : "Retire"} url={url} method="PATCH" body={{ retired: asset.status !== "RETIRED" }} />}
    </div>
  );
}

export function ReturnAsset({ id, tag }: { id: string; tag: string }) {
  return <ActionButton label="Returned" ariaLabel={`Returned: ${tag}`} url={`/api/v1/assets/${id}/return`} method="POST" />;
}
