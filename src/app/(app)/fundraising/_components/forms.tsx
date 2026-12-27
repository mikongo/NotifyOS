"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";
import { KINDS, label } from "./labels";

type Person = { value: string; label: string };
const act = (id: string, body: Record<string, unknown>) => api(`/api/v1/funding/${id}/actions`, { method: "POST", body });
const optional = (value: string) => value || undefined;

export function AddOpportunity() {
  return (
    <FormDialog trigger="Add opportunity" title="Add an opportunity" description="Use the organiser's own page as the link."
      fields={[
        { name: "officialLink", label: "Official link", required: true, placeholder: "https://" },
        { name: "name", label: "Name", required: true },
        { name: "organiser", label: "Organiser", required: true },
        { name: "kind", label: "Kind", type: "select", required: true, options: KINDS.map((kind) => ({ value: kind, label: label(kind) })) },
        { name: "deadline", label: "Deadline", type: "date" },
      ]}
      onSubmit={({ deadline, ...values }) => api("/api/v1/funding", { method: "POST", body: { ...values, deadline: deadline ? `${deadline}T23:59:00+03:00` : null } })}
    />
  );
}

export function Pursue({ id, owners, me }: { id: string; owners: Person[]; me: string }) {
  return (
    <FormDialog trigger="Pursue this" triggerVariant="default" title="Pursue this opportunity" description="The owner approves the final version and sends it."
      fields={[
        { name: "ownerId", label: "Owner", type: "select", required: true, options: owners, defaultValue: owners.some((o) => o.value === me) ? me : owners[0]?.value },
        { name: "estimatedHours", label: "Estimated hours of work", type: "number", min: "1", max: "500", hint: "Small is up to 4, medium 5 to 15, large more." },
        { name: "hoursPerWeek", label: "Owner's hours a week for applications", type: "number", min: "1", max: "60", defaultValue: 8 },
      ]}
      onSubmit={(v) => act(id, { action: "pursue", ownerId: v.ownerId, estimatedHours: optional(v.estimatedHours), hoursPerWeek: optional(v.hoursPerWeek) })}
    />
  );
}

export function HandOver({ id, owners }: { id: string; owners: Person[] }) {
  return (
    <FormDialog trigger="Hand over" title="Hand over this application" description="You stay responsible until they accept."
      fields={[{ name: "ownerId", label: "New owner", type: "select", required: true, options: owners }]}
      onSubmit={(v) => act(id, { action: "transfer", ownerId: v.ownerId })}
    />
  );
}

export function RecordSubmission({ id }: { id: string }) {
  return (
    <FormDialog trigger="Record that I sent it" triggerVariant="default" title="Record the submission" description="Only after you have sent the approved version yourself."
      fields={[{ name: "proof", label: "Proof", type: "textarea", required: true, placeholder: "Confirmation number, email or where the confirmation is saved" }]}
      onSubmit={(v) => act(id, { action: "submitted", proof: v.proof })}
    />
  );
}

export function RecordResult({ id }: { id: string }) {
  return (
    <FormDialog trigger="Record the result" title="Record the result"
      fields={[
        { name: "won", label: "Result", type: "select", required: true, options: [{ value: "yes", label: "Won" }, { value: "no", label: "Not selected" }] },
        { name: "note", label: "Feedback and lessons", type: "textarea" },
      ]}
      onSubmit={(v) => act(id, { action: "result", won: v.won === "yes", note: optional(v.note) })}
    />
  );
}
