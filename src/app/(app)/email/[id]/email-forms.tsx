"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";
import { PRIORITY } from "../labels";

export function SortEmail({ id, priority, opportunityId, applications }: { id: string; priority: string; opportunityId: string | null; applications: { value: string; label: string }[] }) {
  return (
    <FormDialog trigger="Change group or link" triggerVariant="outline" title="Change where this belongs"
      fields={[
        { name: "priority", label: "Group", type: "select", required: true, defaultValue: priority === "UNSORTED" ? "INFO" : priority, options: (["URGENT", "NEEDS_REPLY", "INFO", "IGNORE"] as const).map((value) => ({ value, label: PRIORITY[value].title })) },
        ...(applications.length ? [{ name: "opportunityId", label: "Application", type: "select" as const, defaultValue: opportunityId, options: applications, blank: "Not about an application" }] : []),
      ]}
      onSubmit={(v) => api(`/api/v1/emails/${id}`, { method: "PATCH", body: { priority: v.priority, ...(applications.length ? { opportunityId: v.opportunityId || null } : {}) } })}
    />
  );
}

export function AddLead({ id, name }: { id: string; name: string }) {
  return (
    <FormDialog trigger="Add to CRM" triggerVariant="outline" title="Add the sender as a lead" description="Their email address and the summary are added for you."
      fields={[{ name: "name", label: "Name", required: true, defaultValue: name }, { name: "company", label: "Company" }, { name: "phone", label: "Phone", type: "tel" }]}
      onSubmit={(v, allowDuplicate) => api(`/api/v1/emails/${id}/lead`, { method: "POST", body: { ...v, allowDuplicate } })}
    />
  );
}
