import Image from "next/image";
import { cn } from "@/lib/utils";

/** Sekani's face, used wherever the assistant speaks or is opened. */
export function SekaniMark({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex size-8 shrink-0 overflow-hidden rounded-full bg-sidebar", className)}>
      <Image src="/brand/sekani-avatar.png" alt="" width={384} height={384} sizes="96px" draggable={false} className="size-full scale-[1.18] select-none object-cover" />
    </span>
  );
}
