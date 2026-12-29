"use client";

import { useEffect, useState } from "react";

/** Uses the person's own clock, so it is filled in after the page loads. */
export function Greeting({ firstName }: { firstName: string | null }) {
  const [part, setPart] = useState<string | null>(null);
  useEffect(() => {
    const hour = new Date().getHours();
    setPart(hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");
  }, []);
  return <h2 className="text-[26px] sm:text-[34px] leading-tight font-semibold">{part ?? "Hello"}{firstName ? `, ${firstName}` : ""}</h2>;
}
