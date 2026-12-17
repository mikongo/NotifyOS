import Image from "next/image";
import { cn } from "@/lib/utils";

/** Sekani's mark (the Notify Labs lion), used wherever the assistant speaks or is opened. */
export function SekaniMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-sidebar", className)}
    >
      <Image
        src="/brand/sekani-mark.png"
        alt=""
        width={256}
        height={256}
        sizes="48px"
        draggable={false}
        className="size-[80%] select-none object-contain"
      />
    </span>
  );
}
