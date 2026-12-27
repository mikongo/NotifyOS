"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const ASK_EVENT = "sekani:ask";
export type AskDetail = { message: string; agentKey?: string };

/** Opens the panel and fills in the message. The person still presses Send. */
export function AskButton({ message, agentKey, children, className, variant = "outline" }: { message: string; agentKey?: string; children: ReactNode; className?: string; variant?: "outline" | "ghost" | "default" }) {
  return (
    <Button type="button" variant={variant} className={cn(className)} onClick={() => window.dispatchEvent(new CustomEvent<AskDetail>(ASK_EVENT, { detail: { message, agentKey } }))}>
      {children}
    </Button>
  );
}
