"use client";

import { useEffect } from "react";
import { resumePush } from "@/lib/client/push";

/** Does nothing on a device where phone notifications were never turned on. */
export function PushKeeper() {
  useEffect(() => { void resumePush().catch(() => {}); }, []);
  return null;
}
