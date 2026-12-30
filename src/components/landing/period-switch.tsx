import Link from "next/link";
import { cn } from "@/lib/utils";

export function PeriodSwitch({ options }: { options: { href: string; label: string; active: boolean }[] }) {
  return (
    <nav aria-label="Period" className="flex flex-wrap rounded-full bg-muted p-1 text-sm">
      {options.map((option) => (
        <Link key={option.href} href={option.href} aria-current={option.active ? "true" : undefined} className={cn("rounded-full px-2.5 py-1 sm:px-3 sm:py-1.5", option.active && "bg-card font-medium shadow-sm")}>{option.label}</Link>
      ))}
    </nav>
  );
}
