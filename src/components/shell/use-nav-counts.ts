"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";

/** Counted again on each page, each minute, and on coming back to the tab. If counting fails, no number is shown. */
export function useNavCounts() {
  const pathname = usePathname();
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let current = true;
    const load = () => {
      if (document.hidden) return;
      api<Record<string, number>>("/api/v1/navigation/counts").then((next) => { if (current) setCounts(next); }, () => { if (current) setCounts({}); });
    };
    load();
    const timer = setInterval(load, 60000);
    document.addEventListener("visibilitychange", load);
    return () => { current = false; clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [pathname]);
  return counts;
}
