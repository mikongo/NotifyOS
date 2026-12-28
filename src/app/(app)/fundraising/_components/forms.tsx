"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";
import { KINDS, label } from "./labels";

type Person = { value: string; label: string };
const act = (id: string, body: Record<string, unknown>) => api(`/api/v1/funding/${id}/actions`, { method: "POST", body });
const optional = (value: string) => value || undefined;

const amountFields = (amount: { name: string; label: string }, value?: string, currency?: string | null) => [
  { ...amount, placeholder: "500000", defaultValue: value },
  { name: "currency", label: "Currency", defaultValue: currency ?? "KES", hint: "Such as KES or USD." },
];
const priced = (name: string, amount: string, currency: string) => (amount ? { [name]: amount, currency } : {});

export function SetTargets({ year, targets }: { year: number; targets: { currency: string; amount: string; alreadyRaised: string; applications: number } | null }) {
  return (
    <FormDialog trigger="Set targets" triggerVariant="default" title={`Fundraising targets for ${year}`}
      fields={[
        { name: "amount", label: "Amount to raise", required: true, defaultValue: targets?.amount },
        { name: "currency", label: "Currency", required: true, defaultValue: targets?.currency ?? "KES" },
        { name: "alreadyRaised", label: "Already raised this year, not recorded on an application here", defaultValue: targets?.alreadyRaised ?? "0" },
        { name: "applications", label: "Applications to submit", type: "number", min: "0", max: "1000", defaultValue: targets?.applications ?? 0 },
      ]}
      onSubmit={(v) => api("/api/v1/funding/targets", { method: "PUT", body: { year, amount: v.amount, currency: v.currency, alreadyRaised: v.alreadyRaised || "0", applications: v.applications || 0 } })}
    />
  );
}

export function AddOpportunity() {
  return (
    <FormDialog trigger="Add opportunity" title="Add an opportunity" description="Use the organiser's own page as the link."
      fields={[
        { name: "officialLink", label: "Official link", required: true, placeholder: "https://" },
        { name: "name", label: "Name", required: true },
        { name: "organiser", label: "Organiser", required: true },
        { name: "kind", label: "Kind", type: "select", required: true, options: KINDS.map((kind) => ({ value: kind, label: label(kind) })) },
        { name: "deadline", label: "Deadline", type: "date" },
        ...amountFields({ name: "amountSought", label: "Amount we could get" }),
      ]}
      onSubmit={({ deadline, amountSought, currency, ...values }) => api("/api/v1/funding", { method: "POST", body: { ...values, ...priced("amountSought", amountSought, currency), deadline: deadline ? `${deadline}T23:59:00+03:00` : null } })}
    />
  );
}

export function Pursue({ id, owners, me, amount, currency }: { id: string; owners: Person[]; me: string; amount?: string; currency?: string | null }) {
  return (
    <FormDialog trigger="Pursue this" triggerVariant="default" title="Pursue this opportunity" description="The owner approves the final version and sends it."
      fields={[
        { name: "ownerId", label: "Owner", type: "select", required: true, options: owners, defaultValue: owners.some((o) => o.value === me) ? me : owners[0]?.value },
        { name: "estimatedHours", label: "Estimated hours of work", type: "number", min: "1", max: "500", hint: "Small is up to 4, medium 5 to 15, large more." },
        { name: "hoursPerWeek", label: "Owner's hours a week for applications", type: "number", min: "1", max: "60", defaultValue: 8 },
        ...amountFields({ name: "amountSought", label: "Amount we are asking for" }, amount, currency),
      ]}
      onSubmit={(v) => act(id, { action: "pursue", ownerId: v.ownerId, estimatedHours: optional(v.estimatedHours), hoursPerWeek: optional(v.hoursPerWeek), ...priced("amountSought", v.amountSought, v.currency) })}
    />
  );
}

export function DecideLater({ id }: { id: string }) {
  return (
    <FormDialog trigger="Maybe later" title="Ask me again on a date" fields={[{ name: "reviewOn", label: "Ask again on", type: "date", required: true }]}
      onSubmit={(v) => act(id, { action: "later", reviewOn: v.reviewOn })}
    />
  );
}

export function Blockers({ id, doItMyself, blockedBy }: { id: string; doItMyself: string | null; blockedBy: string | null }) {
  return (
    <FormDialog trigger="What needs a person" title="What needs a person" description="Leave a box empty to clear it. While it waits on something, it cannot be sent for approval."
      fields={[
        { name: "blockedBy", label: "Waiting on", defaultValue: blockedBy ?? undefined, placeholder: "Account needed on the organiser's site" },
        { name: "doItMyself", label: "Only the owner can do", type: "textarea", defaultValue: doItMyself ?? undefined, placeholder: "Record a video, sign the form, pay the fee" },
      ]}
      onSubmit={(v) => act(id, { action: "blockers", blockedBy: v.blockedBy || null, doItMyself: v.doItMyself || null })}
    />
  );
}

export function SetLimits({ limits }: { limits: { applications: number; reviews: number; selfTasks: number; fromHour: number; toHour: number } }) {
  const count = (name: string, label: string, value: number, min = "1", max = "20") => ({ name, label, type: "number" as const, required: true, min, max, defaultValue: value });
  return (
    <FormDialog trigger="Change limits" title="Daily limits for each person" description="Work is booked Monday to Friday, in Nairobi time."
      fields={[
        count("applications", "Applications worked on in a day", limits.applications),
        count("reviews", "Drafts reviewed in a day", limits.reviews),
        count("selfTasks", "Do-it-myself tasks in a day", limits.selfTasks),
        count("fromHour", "Working day starts (hour, 0 to 22)", limits.fromHour, "0", "22"),
        count("toHour", "Working day ends (hour, 1 to 24)", limits.toHour, "1", "24"),
      ]}
      onSubmit={(v) => api("/api/v1/funding/limits", { method: "PUT", body: v })}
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

export function RecordResult({ id, currency }: { id: string; currency?: string | null }) {
  return (
    <FormDialog trigger="Record the result" title="Record the result"
      fields={[
        { name: "won", label: "Result", type: "select", required: true, options: [{ value: "yes", label: "Won" }, { value: "no", label: "Not selected" }] },
        ...amountFields({ name: "amountAwarded", label: "Amount awarded, if won" }, undefined, currency),
        { name: "note", label: "Feedback and lessons", type: "textarea" },
      ]}
      onSubmit={(v) => act(id, { action: "result", won: v.won === "yes", note: optional(v.note), ...priced("amountAwarded", v.amountAwarded, v.currency) })}
    />
  );
}
