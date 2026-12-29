import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="grid grid-cols-2 gap-2.5 sm:gap-[14px] lg:grid-cols-4">
      {[1, 2, 3, 4].map((card) => <Skeleton key={card} className="h-32 rounded-[18px] motion-reduce:animate-none" />)}
    </div>
  );
}
