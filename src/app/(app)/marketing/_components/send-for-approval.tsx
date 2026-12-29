"use client";

import { FormDialog } from "@/components/form-dialog";
import { api } from "@/lib/client/api";

export function SendForApproval({ item, documents }: { item: { id: string; title: string }; documents: { id: string; title: string }[] }) {
  return (
    <FormDialog
      trigger="Send for approval"
      title={`Send ${item.title} for approval`}
      description="Someone else approves exactly what you send. Approving schedules it; nothing is posted."
      submitLabel="Send for approval"
      fields={[
        { name: "text", label: "Final text", type: "textarea", required: true },
        { name: "files", label: "Files to post by hand", type: "textarea", hint: "Large files kept outside Notify OS, such as videos: a name or an https link, one per line." },
      ]}
      onSubmit={(values) => api(`/api/v1/content/${item.id}/request-approval`, {
        method: "POST",
        body: {
          text: values.text,
          files: values.files.split("\n").map((line) => line.trim()).filter(Boolean),
          documentIds: Object.keys(values).filter((key) => key.startsWith("document:")).map((key) => key.slice("document:".length)),
        },
      })}
    >
      {documents.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">Attach documents (optional)</legend>
          <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border p-2">
            {documents.map((document) => (
              <label key={document.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name={`document:${document.id}`} />{document.title}</label>
            ))}
          </div>
        </fieldset>
      )}
    </FormDialog>
  );
}
