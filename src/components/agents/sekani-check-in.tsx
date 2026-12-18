"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { SekaniMark } from "./sekani-mark";

type CheckInTask = { id: string; title: string; dueDate: string; project: string | null; when?: "today" | "tomorrow" };
export type CheckIn = {
  greeting: string;
  firstName: string | null;
  overdue: CheckInTask[];
  overdueCount: number;
  dueSoon: CheckInTask[];
  approvalsWaiting: number;
  unreadNotifications: number;
  lastConversation: { agentName: string; topic: string; startedAt: string } | null;
  suggestions: string[];
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const shortDate = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Sekani's opening message: a check-in built from the person's own tasks and approvals, then a few things to ask. */
export function SekaniCheckIn({ onSuggest, disabled }: { onSuggest: (text: string) => void; disabled?: boolean }) {
  const [checkIn, setCheckIn] = useState<CheckIn | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    api<CheckIn>("/api/v1/sekani/check-in").then((result) => { if (live) setCheckIn(result); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const lines: string[] = [];
  if (checkIn) {
    if (checkIn.overdueCount) {
      const first = checkIn.overdue[0];
      lines.push(`${plural(checkIn.overdueCount, "task is", "tasks are")} overdue, starting with "${first.title}" (due ${shortDate(first.dueDate)}).`);
    }
    if (checkIn.dueSoon.length) {
      const today = checkIn.dueSoon.filter((task) => task.when === "today").length;
      const tomorrow = checkIn.dueSoon.length - today;
      lines.push([today && `${plural(today, "task", "tasks")} due today`, tomorrow && `${plural(tomorrow, "task", "tasks")} due tomorrow`].filter(Boolean).join(" and ").replace(/^./, (c) => c.toUpperCase()) + ".");
    }
    if (checkIn.approvalsWaiting) lines.push(`${plural(checkIn.approvalsWaiting, "approval is", "approvals are")} waiting for your decision.`);
    if (checkIn.lastConversation) lines.push(`Last time you asked the ${checkIn.lastConversation.agentName} agent: "${checkIn.lastConversation.topic}"`);
    if (lines.length === 0) lines.push("Nothing is overdue or waiting for you. Ask me anything about Notify OS.");
  }

  return (
    <div className="flex h-full flex-col justify-center gap-4 p-2" data-testid="sekani-check-in">
      <div className="flex gap-2.5">
        <SekaniMark className="size-9" />
        <div className="min-w-0 flex-1 space-y-1.5 rounded-2xl rounded-tl-md bg-muted px-3.5 py-2.5 text-sm">
          {!checkIn && !failed && <p className="text-muted-foreground" role="status">Checking in...</p>}
          {failed && <p>Hi, I&apos;m Sekani. Ask for a briefing, or about any part of Notify OS.</p>}
          {checkIn && (
            <>
              <p className="font-medium">{checkIn.greeting}{checkIn.firstName ? `, ${checkIn.firstName}` : ""}. I&apos;m Sekani.</p>
              {lines.map((line) => <p key={line}>{line}</p>)}
            </>
          )}
        </div>
      </div>
      {checkIn && checkIn.suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2 pl-11" aria-label="Suggestions">
          {checkIn.suggestions.map((text) => (
            <button
              key={text}
              type="button"
              disabled={disabled}
              onClick={() => onSuggest(text)}
              className="rounded-full border border-input bg-background px-3 py-1.5 text-xs transition-colors hover:bg-accent disabled:opacity-50"
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
