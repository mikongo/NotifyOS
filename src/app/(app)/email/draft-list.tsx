import Link from "next/link";
import type { listDrafts } from "@services/email-drafts";
import { Badge } from "@/components/ui/badge";
import { when } from "./labels";

export function DraftList({ items, empty }: { items: Awaited<ReturnType<typeof listDrafts>>; empty: string }) {
  if (!items.length) return <p className="rounded-[18px] border bg-card p-8 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y overflow-hidden rounded-[18px] border bg-card">
      {items.map((item) => {
        const person = item.status === "SENT" ? item.sentBy : item.createdBy;
        return (
          <li key={item.id}>
            <Link href={`/email/drafts/${item.id}`} className="block px-5 py-3.5 transition-colors outline-none hover:bg-muted focus-visible:bg-muted">
              <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="min-w-0 font-medium break-words">{item.subject || "(no subject yet)"}</span>
                <span className="text-xs text-muted-foreground">{when(item.sentAt ?? item.updatedAt)}</span>
              </span>
              <span className="block text-sm break-words text-muted-foreground">To {item.to.join(", ") || "nobody yet"}. {item.status === "SENT" ? "Approved and sent" : "Written"} by {item.byAgent && item.status !== "SENT" ? "the Inbox agent" : person?.name ?? person?.email ?? "someone who has left"}.</span>
              <span className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
                {item.status !== "SENT" && item.inReplyTo?.priority === "URGENT" && <Badge variant="destructive">Urgent</Badge>}
                {item.status === "UNCERTAIN" && <Badge variant="outline">May have been sent: please check</Badge>}
                {item.status === "SENDING" && <Badge variant="outline">Sending</Badge>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
